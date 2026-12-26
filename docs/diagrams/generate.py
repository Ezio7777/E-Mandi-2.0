#!/usr/bin/env python3
"""Builds the .drawio files and the tables section of docs/SCHEMA.md. Standard library only.

    python3 docs/diagrams/generate.py          write the files
    python3 docs/diagrams/generate.py --check  fail if the files are out of date

Edit schema.spec or the functions below, not the .drawio files: they are overwritten.
The script stops if boxes overlap, a line runs through a box, or labels collide.
"""
import sys
from pathlib import Path
from xml.sax.saxutils import quoteattr

HERE = Path(__file__).resolve().parent
SCHEMA_MD = HERE.parent / "SCHEMA.md"
BEGIN, END = "<!-- tables:begin (generated from docs/diagrams/schema.spec) -->", "<!-- tables:end -->"

C = {  # fill, border
    "green": ("#E3F1E7", "#2B6E4F"), "blue": ("#E2ECF9", "#3B6EA8"), "amber": ("#FCEFD2", "#B07A1E"), "red": ("#F9E1DE", "#B3402F"),
    "grey": ("#F1F1EF", "#8A8A85"), "purple": ("#ECE6F6", "#6C55A3"), "white": ("#FFFFFF", "#55605A"),
}


class Page:
    def __init__(self, name):
        self.name, self.cells, self.boxes, self.segs, self.labels, self.errors, self.n = name, [], {}, [], [], [], 0

    def _id(self, p="c"):
        self.n += 1
        return f"{p}{self.n}"

    def _cell(self, cid, value, style, x, y, w, h):
        self.cells.append(f'<mxCell id={quoteattr(cid)} value={quoteattr(value)} style={quoteattr(style)} vertex="1" parent="1">'
                          f'<mxGeometry x="{x:g}" y="{y:g}" width="{w:g}" height="{h:g}" as="geometry"/></mxCell>')

    def box(self, cid, text, x, y, w=170, h=60, color="white", shape="", bold=False, size=12, align="center"):
        fill, line = C[color]
        extra = "align=left;spacingLeft=10;" if align == "left" else ""
        self._cell(cid, text.replace("\n", "<br>"), f"rounded=1;arcSize=8;whiteSpace=wrap;html=1;{shape}fillColor={fill};strokeColor={line};fontSize={size};"
                   f"fontColor=#1E2622;{extra}{'fontStyle=1;' if bold else ''}", x, y, w, h)
        for o, b in self.boxes.items():
            if not b[4] and x < b[0] + b[2] and b[0] < x + w and y < b[1] + b[3] and b[1] < y + h:
                self.errors.append(f"boxes overlap: {cid} and {o}")
        self.boxes[cid] = (x, y, w, h, False)

    def group(self, cid, title, x, y, w, h, color="grey"):
        fill, line = C[color]
        self._cell(cid, title, f"rounded=1;arcSize=3;whiteSpace=wrap;html=1;verticalAlign=top;align=left;spacingLeft=10;spacingTop=4;fontStyle=1;fontSize=13;"
                   f"fillColor={fill};strokeColor={line};fillOpacity=45;fontColor={line};", x, y, w, h)
        self.boxes[cid] = (x, y, w, h, True)

    def text(self, value, x, y, w, h=24, size=12, bold=False, color="#55605A"):
        self._cell(self._id("t"), value.replace("\n", "<br>"), f"text;html=1;whiteSpace=wrap;align=left;verticalAlign=top;fontSize={size};fontColor={color};"
                   f"{'fontStyle=1;' if bold else ''}", x, y, w, h)

    def port(self, cid, side, f):
        x, y, w, h, _ = self.boxes[cid]
        return {"l": (x, y + h * f), "r": (x + w, y + h * f), "t": (x + w * f, y), "b": (x + w * f, y + h)}[side]

    def edge(self, a, pa, b, pb, label="", via=None, mid=None, both=False, dashed=False, at=None, color="#55605A", arrows=None):
        """pa / pb are like 'r', 'r.3' (side and position). via = corner points. mid = where the middle leg of a Z shaped line goes."""
        (sa, fa), (sb, fb) = ((p[0], float("0" + p[1:]) if len(p) > 1 else .5) for p in (pa, pb))
        p, q = self.port(a, sa, fa), self.port(b, sb, fb)
        if via is None:
            ha, hb = sa in "lr", sb in "lr"
            if ha and hb:
                m = mid if mid is not None else (p[0] + q[0]) / 2
                via = [] if abs(p[1] - q[1]) < .5 else [(m, p[1]), (m, q[1])]
            elif not ha and not hb:
                m = mid if mid is not None else (p[1] + q[1]) / 2
                via = [] if abs(p[0] - q[0]) < .5 else [(p[0], m), (q[0], m)]
            else:
                via = [(q[0], p[1])] if ha else [(p[0], q[1])]
        pts = [p, *via, q]
        for s, e in zip(pts, pts[1:]):
            if abs(s[0] - e[0]) > .5 and abs(s[1] - e[1]) > .5:
                self.errors.append(f"slanted line {a} to {b}: {s} {e}")
            self.segs.append((a, b, s, e))
        ends = arrows or f"endArrow=block;endFill=1;{'startArrow=block;startFill=1;' if both else ''}"

        def con(k, side, f):
            x, y = {"l": (0, f), "r": (1, f), "t": (f, 0), "b": (f, 1)}[side]
            return f"{k}X={x:g};{k}Y={y:g};{k}Dx=0;{k}Dy=0;"
        cid = self._id("e")
        way = "".join(f'<mxPoint x="{x:g}" y="{y:g}"/>' for x, y in via)
        self.cells.append(f'<mxCell id="{cid}" style={quoteattr(f"edgeStyle=none;rounded=1;html=1;strokeColor={color};strokeWidth=1.3;{ends}" + con("exit", sa, fa) + con("entry", sb, fb) + ("dashed=1;" if dashed else ""))} '
                          f'edge="1" parent="1" source={quoteattr(a)} target={quoteattr(b)}><mxGeometry relative="1" as="geometry">'
                          + (f'<Array as="points">{way}</Array>' if way else "") + "</mxGeometry></mxCell>")
        if label:
            self._label(cid, pts, label, at, f"{a} to {b}")

    def _label(self, cid, pts, label, at, who, above=False):
        lens = [abs(s[0] - e[0]) + abs(s[1] - e[1]) for s, e in zip(pts, pts[1:])]
        i = at if at is not None else lens.index(max(lens))
        frac = (sum(lens[:i]) + lens[i] / 2) / sum(lens)
        cx, cy = (pts[i][0] + pts[i + 1][0]) / 2, (pts[i][1] + pts[i + 1][1]) / 2
        lines = label.split("\n")
        w, h = max(map(len, lines)) * 5.9 + 6, 14 * len(lines) + 2
        self.cells.append(f'<mxCell id="{cid}l" value={quoteattr("<br>".join(lines))} style="edgeLabel;html=1;align=center;verticalAlign={"bottom" if above else "middle"};'
                          f'fontSize=11;fontColor=#1E2622;labelBackgroundColor=#FFFFFF;" vertex="1" connectable="0" parent="{cid}">'
                          f'<mxGeometry x="{2 * frac - 1:.4f}" relative="1" as="geometry"><mxPoint as="offset"/></mxGeometry></mxCell>')
        self.labels.append((who, label, cx - w / 2, cy - (h if above else h / 2), w, h, cid))
        return w

    def check(self):
        def hits(s, e, x, y, w, h, pad=0):
            x1, x2, y1, y2 = min(s[0], e[0]), max(s[0], e[0]), min(s[1], e[1]), max(s[1], e[1])
            return x1 < x + w - pad and x2 > x + pad and y1 < y + h - pad and y2 > y + pad
        solid = {k: v for k, v in self.boxes.items() if not v[4]}
        for a, b, s, e in self.segs:
            for k, v in solid.items():
                if hits(s, e, *v[:4], pad=1):
                    self.errors.append(f"line {a} to {b} runs through {k}")
        for i, (who, t, x, y, w, h, _) in enumerate(self.labels):
            for k, v in solid.items():
                if x < v[0] + v[2] and v[0] < x + w and y < v[1] + v[3] and v[1] < y + h:
                    self.errors.append(f"label '{t}' touches box {k}")
            for o in self.labels[i + 1:]:
                if x < o[2] + o[4] and o[2] < x + w and y < o[3] + o[5] and o[3] < y + h:
                    self.errors.append(f"labels collide: '{t}' and '{o[1]}'")
            for a, b, s, e in self.segs:
                if f"{a} to {b}" != who and hits(s, e, x, y, w, h, pad=1):
                    self.errors.append(f"line {a} to {b} crosses label '{t}'")
        for i, (a, b, s, e) in enumerate(self.segs):
            for a2, b2, s2, e2 in self.segs[i + 1:]:
                if {a, b} == {a2, b2} or b == b2:
                    continue
                for k in (0, 1):
                    if abs(s[k] - e[k]) < .5 and abs(s2[k] - e2[k]) < .5 and abs(s[k] - s2[k]) < 3:
                        lo, hi = max(min(s[1 - k], e[1 - k]), min(s2[1 - k], e2[1 - k])), min(max(s[1 - k], e[1 - k]), max(s2[1 - k], e2[1 - k]))
                        if hi - lo > 2:
                            self.errors.append(f"lines overlap: {a} to {b} and {a2} to {b2}")

    def xml(self, i):
        w = max(b[0] + b[2] for b in self.boxes.values()) + 60
        h = max(b[1] + b[3] for b in self.boxes.values()) + 60
        return (f'<diagram id="p{i}" name={quoteattr(self.name)}><mxGraphModel dx="1200" dy="800" grid="1" gridSize="10" guides="1" tooltips="1" connect="1" arrows="1" fold="1" '
                f'page="1" pageScale="1" pageWidth="{w:g}" pageHeight="{h:g}" math="0" shadow="0"><root><mxCell id="0"/><mxCell id="1" parent="0"/>\n'
                + "\n".join(self.cells) + "\n</root></mxGraphModel></diagram>")


# ---------------------------------------------------------------- sequence diagrams
def sequence(name, title, people, steps, gap=215):
    """steps: (from, to, text) | ('note', first, last, text) | ('section', text)"""
    p = Page(name)
    p.text(title, 40, 16, 900, 28, 17, True, "#1E2622")
    xs, y = {}, 150
    for i, (k, label, color) in enumerate(people):
        xs[k] = 120 + i * gap
        p.box(k, label, xs[k] - 80, 60, 160, 50, color, bold=True)
    right = xs[people[-1][0]] + 100
    body, num = [], 0
    for s in steps:
        if s[0] == "section":
            p.box(p._id("s"), s[1], 30, y - 6, right - 30, 26, "grey", bold=True, align="left")
            y += 56
        elif s[0] == "note":
            x1, x2 = xs[s[1]] - 85, xs[s[2]] + 85
            h = 20 + 15 * (s[3].count("\n") + 1)
            p.box(p._id("n"), s[3], x1, y - 14, x2 - x1, h, "amber", size=11)
            y += h + 24
        else:
            num += 1
            a, b, t = s[:3]  # a 4th item "ask" marks a right-to-left arrow that is a request, not a reply
            x1, x2, cid = xs[a], xs[b], p._id("e")
            y += 14 * t.count("\n")
            dash = "dashed=1;" if x2 < x1 and len(s) == 3 else ""
            body.append(f'<mxCell id="{cid}" style="html=1;strokeColor=#2B4A3C;strokeWidth=1.3;endArrow=block;endFill=1;{dash}" edge="1" parent="1"><mxGeometry relative="1" as="geometry">'
                        f'<mxPoint x="{x1}" y="{y}" as="sourcePoint"/><mxPoint x="{x2}" y="{y}" as="targetPoint"/></mxGeometry></mxCell>')
            keep, p.cells = p.cells, body
            w = p._label(cid, [(x1, y), (x2, y)], f"{num}. {t}", 0, cid, above=True)
            p.cells = keep
            if w > abs(x2 - x1) + 2:
                p.errors.append(f"text wider than arrow: {t}")
            y += 40
    for k, x in xs.items():
        p.cells.insert(0, f'<mxCell id="life-{k}" style="endArrow=none;dashed=1;strokeColor=#B9C2BC;html=1;" edge="1" parent="1"><mxGeometry relative="1" as="geometry">'
                          f'<mxPoint x="{x}" y="110" as="sourcePoint"/><mxPoint x="{x}" y="{y}" as="targetPoint"/></mxGeometry></mxCell>')
    p.cells += body
    p.boxes["_end"] = (30, y, right - 30, 1, True)
    return p


# ---------------------------------------------------------------- schema
def load_schema():
    tables, cur = {}, None
    for n, raw in enumerate((HERE / "schema.spec").read_text().splitlines(), 1):
        if not raw.strip() or raw.startswith("#"):
            continue
        parts = [x.strip() for x in raw.split("|")]
        if raw.startswith("@"):
            name = parts[0][1:]
            cur = tables[name.rstrip("+")] = {"page": parts[1], "about": parts[2], "updated": name.endswith("+"), "cols": []}
        else:
            if len(parts) != 4:
                raise SystemExit(f"schema.spec line {n}: need 4 parts")
            fl = parts[2].split()
            cur["cols"].append({"name": parts[0], "type": parts[1], "pk": "PK" in fl, "uk": "UK" in fl, "null": "?" in fl,
                                "fk": next((f[1:] for f in fl if f[0] == ">"), None), "note": parts[3]})
    for t, d in tables.items():
        for c in d["cols"]:
            if c["fk"] and c["fk"] not in tables:
                raise SystemExit(f"{t}.{c['name']} points to unknown table {c['fk']}")
    return tables


GROUPS = {"identity": ("People and places", "blue"), "catalog": ("Listings and grading", "green"), "commerce": ("Cart, checkout and orders", "amber"),
          "money": ("Payments and ledger", "red"), "trust": ("Trust and admin", "grey"), "agents": ("Agents, jobs and messages", "purple")}
ER_COLUMNS = {  # a leading * is a small reference to a table on another page
    "identity": [["addresses"], ["profiles", "pincodes"], ["farmer_details"]],
    "catalog": [["categories", "produce_types"], ["listings"], ["gradings", "listing_images"]],
    "commerce": [["carts", "cart_items"], ["checkouts"], ["orders"], ["order_items", "order_events"]],
    "money": [["*checkouts", "payments"], ["refunds", "webhook_events"], ["*orders"], ["ledger_entries"]],
    "trust": [["dispute_messages"], ["disputes", "reviews"], ["*orders"], ["fraud_flags", "audit_logs"]],
    "agents": [["assistant_actions", "assistant_messages"], ["assistant_sessions", "notifications"], ["agent_runs"], ["jobs"]],
}


def er_page(key, tables):
    title, color = GROUPS[key]
    p = Page(title)
    p.text(f"{title}: tables, keys and relations", 40, 16, 900, 28, 17, True, "#1E2622")
    p.text("PK primary key, UK unique, FK foreign key. '?' may be empty. An arrow in the text names the linked table; lines show links between tables on this page.", 40, 44, 1100, 22, 11)
    W, GAP, ROW = 270, 120, 20
    pos = {}
    for ci, col in enumerate(ER_COLUMNS[key]):
        x, y = 40 + ci * (W + GAP), 90 + 10 * (ci % 2)  # the half row shift keeps lines from meeting
        for t in col:
            ref, name = t.startswith("*"), t.lstrip("*")
            cols = [c for c in tables[name]["cols"] if c["pk"]] if ref else tables[name]["cols"]
            fill, line = C["grey" if ref else color]
            head = f"{name}{' (other page)' if ref else ''}"
            p._cell(f"T{name}", head, f"swimlane;html=1;startSize=26;fontStyle=1;fontSize=12;rounded=1;arcSize=4;fillColor={fill};strokeColor={line};swimlaneFillColor=#FFFFFF;fontColor=#1E2622;",
                    x, y, W, 26 + ROW * len(cols) + 4)
            p.boxes[f"T{name}"] = (x, y, W, 26 + ROW * len(cols) + 4, True)
            for i, c in enumerate(cols):
                keys = "/".join(k for k, on in (("PK", c["pk"]), ("FK", c["fk"]), ("UK", c["uk"])) if on)
                txt = f"{keys + '  ' if keys else ''}{c['name']}{'?' if c['null'] else ''}: " + (f"→ {c['fk']}" if c["fk"] else c["type"])
                if len(txt) > 46:
                    p.errors.append(f"row too long: {name}.{c['name']}")
                rid, ry = f"{name}.{c['name']}", y + 26 + i * ROW
                p.box(rid, txt, x + 1, ry, W - 2, ROW, "white", "rounded=0;strokeColor=none;fillColor=none;", bold=c["pk"], size=11, align="left")
                pos[rid] = (ci, name)
            y += 26 + ROW * len(cols) + 4 + 50
    lanes, skipped = {}, []
    for t in [x for col in ER_COLUMNS[key] for x in col if x[0] != "*"]:
        for c in tables[t]["cols"]:
            if not c["fk"]:
                continue
            pk = next(x["name"] for x in tables[c["fk"]]["cols"] if x["pk"])
            a, b = f"{t}.{c['name']}", f"{c['fk']}.{pk}"
            if b not in pos:
                continue
            ca, cb = pos[a][0], pos[b][0]
            if abs(ca - cb) > 1:
                skipped.append(a)
                continue
            gut = min(ca, cb) if ca != cb else ca
            sa, sb = ("r", "l") if cb > ca else ("l", "r") if cb < ca else ("r", "r")
            lanes[gut] = lanes.get(gut, 0) + 1
            x = 40 + gut * (W + GAP) + W + 18 + (lanes[gut] - 1) * 16
            ya, yb = p.port(a, sa, .5)[1], p.port(b, sb, .5)[1]
            many = "ERzeroToOne" if (c["uk"] or c["pk"]) else "ERzeroToMany"
            p.edge(a, sa, b, sb, via=[] if abs(ya - yb) < .5 else [(x, ya), (x, yb)], color=C[color][1],
                   arrows=f"startArrow={many};startFill=0;endArrow={'ERzeroToOne' if c['null'] else 'ERmandOne'};endFill=0;startSize=9;endSize=9;")
    if skipped:
        p.errors.append(f"relations not drawn: {skipped}")
    return p


def er_overview(tables):
    p = Page("Overview")
    p.text(f"Database overview: {len(tables)} tables in 6 groups. Each group has its own page.", 40, 16, 1000, 28, 17, True, "#1E2622")
    spots = {"identity": (40, 80), "catalog": (460, 80), "commerce": (880, 80), "agents": (40, 420), "trust": (460, 420), "money": (880, 420)}
    for k, (x, y) in spots.items():
        names = [t for t, d in tables.items() if d["page"] == k]
        p.box(k, f"<b>{GROUPS[k][0]}</b>\n" + "\n".join(names), x, y, 230, 200, GROUPS[k][1], size=13)
    p.edge("identity", "r", "catalog", "l", "farmer owns\nlistings")
    p.edge("catalog", "r", "commerce", "l", "listing becomes\norder item")
    p.edge("commerce", "b.7", "money", "t.7", "checkout is paid,\norder earns")
    p.edge("commerce", "b.2", "trust", "t.7", "order can be reviewed or disputed", mid=340)
    p.edge("identity", "b", "agents", "t", "user talks to assistant")
    p.edge("agents", "t.8", "catalog", "b.2", "agents grade listings", mid=385)
    p.edge("agents", "r.7", "trust", "l.7", "risk agent\nraises flags")
    return p


def schema_markdown(tables):
    out, num = [], 0
    for k, (title, _) in GROUPS.items():
        num += 1
        out.append(f"### {num}. {title}\n")
        for t, d in tables.items():
            if d["page"] != k:
                continue
            out += [f"#### `{t}`\n", d["about"] + "\n", "| Column | Type | Key | Empty? | Notes |", "|---|---|---|---|---|"]
            for c in d["cols"]:
                keys = ", ".join(x for x in ("PK" if c["pk"] else "", f"FK `{c['fk']}`" if c["fk"] else "", "unique" if c["uk"] else "") if x)
                out.append(f"| `{c['name']}` | {c['type']} | {keys} | {'yes' if c['null'] else ''} | {c['note']} |")
            out.append(f"\nAlso: `created_at`{', `updated_at`' if d['updated'] else ''}.\n")
    return "\n".join(out)


# ---------------------------------------------------------------- the other diagrams
def architecture():
    p = Page("System architecture")
    p.text("E-Mandi system architecture", 40, 16, 700, 28, 17, True, "#1E2622")
    p.box("web", "<b>Web app</b>\nNext.js on Vercel\nfarmer, buyer, admin, demo", 40, 190, 190, 80, "blue")
    p.box("mob", "<b>Mobile app</b>\nExpo, last phase", 40, 400, 190, 80, "blue", "dashed=1;")
    p.group("api", "FastAPI on Render (one process)", 400, 140, 420, 440, "green")
    p.box("routes", "<b>API routes</b>\nlogin check, roles, rate limit", 430, 200, 360, 60)
    p.box("svc", "<b>Services</b>\nall business rules", 430, 310, 170, 70)
    p.box("agents", "<b>Agents</b>\nsupervisor, grading,\nassistant, risk", 620, 310, 170, 70, "purple")
    p.box("repo", "<b>Repositories</b>\ndatabase access", 430, 440, 170, 70)
    p.box("jobs", "<b>Job runner</b>\nreads the jobs table", 620, 440, 170, 70, "amber")
    p.group("supa", "Supabase", 1010, 60, 230, 380, "green")
    p.box("auth", "<b>Auth</b>\nGoogle, email OTP", 1035, 100, 180, 60)
    p.box("store", "<b>Storage</b>\nphotos", 1035, 215, 180, 60)
    p.box("db", "<b>Postgres</b>\npgvector, RLS on,\njobs table", 1035, 345, 180, 75)
    p.box("redis", "<b>Upstash Redis</b>\ncache and rate limit", 1035, 470, 180, 55, "grey")
    p.box("ai", "<b>OpenAI</b>\nvision, assistant, speech", 1035, 555, 180, 55, "purple")
    p.box("pay", "<b>Razorpay</b>\ntest mode", 1035, 640, 180, 55, "red")
    p.edge("web", "r", "routes", "l", "HTTPS + login token")
    p.edge("mob", "r", "routes", "l.8", "same API", via=[(350, 440), (350, 248)], at=0)
    p.edge("web", "t", "auth", "l", "sign in only", via=[(135, 110), (1000, 110), (1000, 130)], at=1)
    p.edge("routes", "b.2361111", "svc", "t")
    p.edge("agents", "l", "svc", "r")
    p.edge("svc", "b", "repo", "t")
    p.edge("jobs", "t", "agents", "b")
    p.edge("repo", "b", "db", "l.7", "SQL as emandi_api", via=[(515, 545), (850, 545), (850, 397.5)], at=1)
    p.edge("api", "r.1", "store", "l", "photos", via=[(915, 184), (915, 245)], at=2)
    p.edge("api", "r.85", "redis", "l", mid=880)
    p.edge("api", "r.9", "ai", "l", via=[(870, 536), (870, 582.5)])
    p.edge("api", "b.7", "pay", "l.3", "create payment, refund", via=[(694, 656.5)], at=1)
    p.edge("pay", "l.8", "api", "b.4", "signed webhook", via=[(568, 684)], at=0)
    return p


def auth_flow():
    P = [("u", "User", "grey"), ("w", "Web app", "blue"), ("s", "Supabase Auth", "green"), ("a", "FastAPI", "green"), ("d", "Postgres", "amber")]
    return sequence("Auth flow", "Sign in, first-time setup and role check", P, [
        ("section", "Sign in with Google or an email code"),
        ("u", "w", "Google, or email"), ("w", "s", "start login or send code"), ("s", "u", "Google page, or 6-digit code by email"), ("u", "w", "approve, or type the code"),
        ("w", "s", "finish login"), ("s", "w", "session with signed token"),
        ("section", "First visit only: choose a role"),
        ("w", "a", "GET /me with the token"), ("note", "a", "a", "check signature, issuer,\naudience and expiry"), ("a", "d", "find profile by auth id"), ("a", "w", "404 profile_required"),
        ("u", "w", "farmer or buyer, name, phone"), ("w", "a", "POST /me/onboarding"), ("note", "a", "d", "role must be farmer or buyer; accepted once;\nadmin is set only by a manual script"), ("a", "d", "create profile"), ("a", "w", "profile with role"),
        ("section", "Every later request"),
        ("w", "a", "request with the token"), ("a", "d", "load role and status"), ("note", "a", "d", "blocked account: 403. The role always comes\nfrom the database, never from the token"), ("a", "w", "data, or 401 / 403"),
    ])


def listing_flow():
    P = [("f", "Farmer (web)", "blue"), ("a", "FastAPI", "green"), ("d", "Postgres", "amber"), ("s", "Storage", "green"), ("g", "Grading agent", "purple"), ("m", "Admin", "grey")]
    return sequence("Listing and grading flow", "Add a listing, then grade it in the background", P, [
        ("section", "Create a draft and add photos"),
        ("f", "a", "POST /listings (draft)"), ("a", "d", "save draft"), ("note", "f", "f", "shrink photos\non the phone"), ("f", "a", "POST /listings/{id}/images"),
        ("note", "a", "a", "check type and size,\nre-encode, remove GPS"), ("a", "s", "save photo and thumbnail"), ("a", "d", "save image rows"),
        ("section", "Publish"),
        ("f", "a", "POST .../publish"), ("a", "d", "active + grading job,\none transaction"), ("a", "f", "live, \"Grade pending\""),
        ("section", "Grade (job, with retries)"),
        ("d", "g", "job: grade this photo set"), ("g", "s", "read photos", "ask"), ("note", "g", "g", "OpenAI vision:\nproduce, quality,\ngrade, reasons"), ("g", "d", "save grading and agent run", "ask"),
        ("note", "a", "g", "Clear result: show the grade as an AI estimate.   Low confidence: stay live without a grade, add to review queue.\nName mismatch: hide the listing and add to review queue.   AI failure after 3 tries: stay live, add to review queue."),
        ("section", "Admin review, only when needed"),
        ("m", "a", "confirm, change the grade, or reject", "ask"), ("a", "d", "final grade + audit log"), ("a", "f", "notification"),
    ], gap=205)


def checkout_flow():
    P = [("b", "Buyer (web)", "blue"), ("a", "FastAPI", "green"), ("d", "Postgres", "amber"), ("r", "Razorpay", "red"), ("f", "Farmer (web)", "blue")]
    return sequence("Checkout and payment flow", "One checkout, one payment, one order per farmer", P, [
        ("section", "Hold stock"),
        ("b", "a", "POST /checkouts\nidempotency key, total seen"), ("note", "a", "d", "First release expired holds, one transaction each. Then one transaction:\nlock listings in id order, check price and stock, reserve, create orders"),
        ("a", "b", "409 if price or stock changed"), ("a", "r", "create payment order"), ("a", "b", "checkout, 15 minute timer"),
        ("section", "Pay"),
        ("b", "r", "pay in the Razorpay window"), ("r", "b", "signed result"), ("b", "a", "POST .../verify"), ("r", "a", "webhook payment.captured", "ask"), ("a", "d", "save event once, add job"),
        ("note", "a", "d", "Both paths and a status check job call the same function.\nIt runs once: stock is sold, orders become paid"), ("a", "b", "orders are paid"), ("a", "f", "new order, accept within 24 hours"),
        ("section", "If something goes wrong"),
        ("note", "b", "r", "Payment failed: buyer can retry until the timer ends.   Timer ended: orders are cancelled and stock is released.\nPaid too late: take the stock again if it is still there, otherwise refund automatically"),
        ("section", "Refund (reject, cancel or dispute)"),
        ("a", "d", "save refund and job first"), ("a", "r", "refund with our refund id"), ("r", "a", "webhook refund.processed", "ask"), ("a", "d", "refund done, order refunded"),
        ("note", "a", "d", "A timeout is saved as unknown and looked up. It is never sent again blindly"),
        ("section", "Finish"),
        ("f", "a", "handover code from the buyer", "ask"), ("a", "d", "delivered, 48 hour window"), ("a", "d", "completed + ledger entries"),
    ], gap=235)


def order_states():
    p = Page("Order states")
    p.text("Order states. Any move that is not drawn here is refused.", 40, 16, 900, 28, 17, True, "#1E2622")
    W, H = 150, 56
    p.box("created", "<b>created</b>\nstock held", 120, 250, W, H, "grey")
    p.box("paid", "<b>paid</b>\nstock sold", 400, 250, W, H, "blue")
    p.box("accepted", "<b>accepted</b>", 670, 250, W, H, "blue")
    p.group("way", "on its way", 950, 190, 190, 180, "blue")
    p.box("shipped", "<b>shipped</b>\ndelivery", 970, 220, W, H, "blue")
    p.box("ready", "<b>ready_for_pickup</b>\npickup", 970, 296, W, H, "blue")
    p.box("delivered", "<b>delivered</b>\n48 hour window", 1290, 252, W, H, "green")
    p.box("completed", "<b>completed</b>\nfarmer is credited", 1590, 252, W, H, "green")
    p.box("cancelled", "<b>cancelled</b>", 400, 100, W, H, "grey")
    p.box("rejected", "<b>rejected</b>", 400, 430, W, H, "red")
    p.box("disputed", "<b>disputed</b>\nadmin decides", 1290, 430, W, H, "amber")
    p.box("refunded", "<b>refunded</b>", 780, 560, W, H, "red")
    p.edge("created", "r", "paid", "l", "payment\nconfirmed")
    p.edge("paid", "r", "accepted", "l", "farmer\naccepts")
    p.edge("accepted", "r", "way", "l.489", "farmer sends\nor packs", via=[])
    p.edge("way", "r.5", "delivered", "l", "handover code", via=[])
    p.edge("delivered", "r", "completed", "l", "buyer confirms\nor 48 hours")
    p.edge("created", "t", "cancelled", "l", "timer ends or\nbuyer cancels", at=1)
    p.edge("paid", "t.15", "cancelled", "b.15", "buyer cancels")
    p.edge("cancelled", "b.85", "paid", "t.85", "paid late,\nstock free")
    p.edge("accepted", "t", "cancelled", "r.75", "farmer, admin\nor 72 hours", at=1)
    p.edge("way", "t", "cancelled", "r.1", "pickup only: not collected", at=1)
    p.edge("paid", "b", "rejected", "t", "farmer rejects\nor 24 hours")
    p.edge("rejected", "b", "refunded", "l", "refund processed", at=1)
    p.edge("way", "b", "disputed", "l", "not received", at=1)
    p.edge("delivered", "b", "disputed", "t", "buyer reports\na problem")
    p.edge("disputed", "r", "completed", "b", "for the farmer,\nor partial refund", at=0)
    p.edge("disputed", "b", "refunded", "r", "full refund processed", at=1)
    p.edge("cancelled", "t", "refunded", "b", "only if it was paid: refund processed", via=[(475, 70), (60, 70), (60, 660), (855, 660)], at=3)
    return p


def agent_workflow():
    p = Page("Agent workflow")
    p.text("Agent workflow. Normal create, read, update and delete calls never pass through agents.", 40, 16, 1000, 28, 17, True, "#1E2622")
    p.box("msg", "<b>User message</b>\ntext, or voice turned into text", 40, 100, 200, 70, "blue")
    p.box("pub", "<b>Photos published</b>\njob: listing.grade", 40, 260, 200, 70, "amber")
    p.box("evt", "<b>Order, payment, listing,\naccount events</b>\njob: risk.check", 40, 420, 200, 80, "amber")
    p.box("sup", "<b>Supervisor</b>\nmessages: small model or rules\nevents: fixed rules only", 380, 250, 210, 90, "purple", bold=False)
    p.box("asst", "<b>Assistant</b>\ntools depend on the role", 760, 100, 200, 70, "purple")
    p.box("grade", "<b>Grading</b>\nvision model", 760, 260, 200, 70, "purple")
    p.box("risk", "<b>Risk</b>\nfixed rules, no model", 760, 425, 200, 70, "purple")
    p.box("res", "<b>Reserved</b>\ninterface only, not built", 760, 580, 200, 60, "grey", "dashed=1;")
    p.box("read", "<b>Read tools</b>\nsearch, my stock, my orders", 1130, 60, 220, 60, "green")
    p.box("write", "<b>Proposed change</b>\nwaits for the Confirm button", 1130, 150, 220, 60, "amber")
    p.box("svc", "<b>Normal service</b>\nsame checks as the app", 1460, 150, 200, 60, "green")
    p.box("shown", "<b>Grade on the listing</b>\nshown as AI estimate", 1130, 245, 220, 55, "green")
    p.box("queue", "<b>Admin review queue</b>\nlow confidence or mismatch", 1130, 325, 220, 55, "grey")
    p.box("flag", "<b>Fraud flag</b>\nreason + severity, admin decides", 1130, 432, 220, 56, "grey")
    p.box("log", "<b>agent_runs</b>: every run is logged with input summary, output, model, tokens, cost, time and errors.   Limits: per user, per day, and one daily spending cap.", 380, 700, 970, 44, "white", size=12)
    p.edge("msg", "r", "sup", "t", at=0)
    p.edge("pub", "r", "sup", "l")
    p.edge("evt", "r", "sup", "b", at=0)
    p.edge("sup", "r.2", "asst", "l", "message", at=2, mid=640)
    p.edge("sup", "r.5", "grade", "l", "grade", via=[])
    p.edge("sup", "r.8", "risk", "l", "check", at=2, mid=650)
    p.edge("sup", "b.2", "res", "l", dashed=True)
    p.edge("asst", "r.3", "read", "l", mid=1045)
    p.edge("asst", "r.7", "write", "l", mid=1045)
    p.edge("write", "r", "svc", "l", "user confirms")
    p.edge("grade", "r.3", "shown", "l", "confident", mid=1085, at=0)
    p.edge("grade", "r.7", "queue", "l", "not sure", mid=1085, at=0)
    p.edge("risk", "r", "flag", "l")
    return p


def deployment():
    p = Page("Deployment")
    p.text("Deployment: test site from dev, live site from main, local work without any cloud account", 40, 16, 1100, 28, 17, True, "#1E2622")
    p.box("git", "<b>GitHub</b>\ndev and main branches", 40, 180, 190, 70, "grey")
    p.box("ci", "<b>GitHub Actions</b>\nlint, types, tests, build,\nclient and diagrams up to date", 40, 360, 190, 85, "grey")
    p.group("cloud", "Online", 440, 70, 800, 430, "green")
    p.box("vercel", "<b>Vercel</b>\nnew project, folder apps/web", 480, 175, 220, 80, "blue")
    p.box("render", "<b>Render</b>\nfree web service, apps/backend\nhealth check: /health/live", 480, 360, 220, 85, "green")
    p.box("supa", "<b>Supabase</b>\nAuth, Postgres, Storage", 960, 175, 240, 80, "green")
    p.box("upstash", "<b>Upstash Redis</b>", 960, 330, 240, 45, "grey")
    p.box("ext", "<b>Razorpay test, OpenAI</b>", 960, 420, 240, 45, "red")
    p.box("smtp", "<b>Email sender (SMTP)</b>\nlogin codes", 960, 100, 240, 45, "grey")
    p.box("mon", "<b>Uptime monitor</b>\nevery 10 minutes", 480, 540, 220, 55, "grey")
    p.edge("git", "b", "ci", "t", "every push")
    p.edge("git", "r", "vercel", "l", "auto deploy", at=0, via=None)
    p.edge("ci", "r", "render", "l", "deploy when checks pass")
    p.edge("vercel", "b", "render", "t", "API calls, CORS list")
    p.edge("vercel", "r", "supa", "l", "sign in")
    p.edge("render", "r.2", "supa", "l.8", "session pooler", mid=840, at=0)
    p.edge("render", "r.5", "upstash", "l", mid=880)
    p.edge("render", "r.8", "ext", "l", mid=880)
    p.edge("supa", "t", "smtp", "b")
    p.edge("mon", "t", "render", "b", at=0)
    p.group("local", "Your computer (local development)", 440, 640, 800, 180, "amber")
    p.box("lweb", "<b>Web</b>\nlocalhost:3000", 480, 700, 150, 70, "blue")
    p.box("lapi", "<b>API</b>\nlocalhost:8000\nmock payments and AI", 720, 690, 180, 90, "green")
    p.box("lsupa", "<b>Supabase CLI in Docker</b>\nPostgres, Auth, Storage,\ntest inbox, plus local Redis", 1000, 690, 210, 90, "green")
    p.edge("lweb", "r", "lapi", "l")
    p.edge("lapi", "r", "lsupa", "l")
    return p


def main():
    tables = load_schema()
    missing = set(tables) - {t for cols in ER_COLUMNS.values() for col in cols for t in col}
    if missing:
        raise SystemExit(f"tables without a place in the ER diagram: {missing}")
    files = {
        "01-system-architecture": [architecture()], "02-er-diagram": [er_overview(tables)] + [er_page(k, tables) for k in GROUPS], "03-auth-flow": [auth_flow()],
        "04-listing-and-grading-flow": [listing_flow()], "05-checkout-and-payment-flow": [checkout_flow()], "06-order-states": [order_states()],
        "07-agent-workflow": [agent_workflow()], "08-deployment": [deployment()],
    }
    problems, out = [], {}
    for name, pages in files.items():
        for pg in pages:
            pg.check()
            problems += [f"{name} / {pg.name}: {e}" for e in pg.errors]
        out[HERE / f"{name}.drawio"] = ('<mxfile host="app.diagrams.net" compressed="false">\n' + "\n".join(pg.xml(i) for i, pg in enumerate(pages)) + "\n</mxfile>\n")
    if problems:
        raise SystemExit("\n".join(problems))
    md = SCHEMA_MD.read_text()
    out[SCHEMA_MD] = md[:md.index(BEGIN) + len(BEGIN)] + "\n\n" + schema_markdown(tables) + "\n" + md[md.index(END):]
    if "--check" in sys.argv:
        old = [f.name for f, t in out.items() if not f.exists() or f.read_text() != t]
        raise SystemExit(f"out of date, run generate.py: {old}" if old else 0)
    for f, t in out.items():
        f.write_text(t)
    print(f"wrote {len(out)} files, {len(tables)} tables, no layout problems")


if __name__ == "__main__":
    main()
