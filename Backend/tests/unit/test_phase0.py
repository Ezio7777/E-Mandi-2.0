"""Phase 0 regressions that need no database."""
import hashlib
import hmac

from app.agents.voice_intents import extract_quantity_kg
from app.integrations.payments.base import verify_hmac
from app.services.embedding import HashEmbeddingProvider
from app.utils.lang import detect_language
from app.utils.sql import like_escape


def test_quantity_parsing_reads_the_whole_number():
    assert extract_quantity_kg("price for 1,000 kg tomato") == 1000
    assert extract_quantity_kg("1.5 kg") == 2
    assert extract_quantity_kg("2.5 quintal onions") == 250
    assert extract_quantity_kg("500 kg") == 500
    assert extract_quantity_kg("0 kg") is None and extract_quantity_kg("tomato price") is None


def test_everyday_english_is_not_detected_as_hindi():
    assert detect_language("show me tomato price") == "en"
    assert detect_language("aaj tamatar ka bhav kya hai") == "hi"


def test_like_escape_matches_wildcards_literally():
    assert like_escape("100%_off\\") == "100\\%\\_off\\\\"


def test_non_ascii_signature_header_is_rejected_not_a_500():
    good = hmac.new(b"s", b"body", hashlib.sha256).hexdigest()
    assert verify_hmac("s", b"body", good) is True
    assert verify_hmac("s", b"body", "é" * 10) is False


async def test_query_without_word_characters_gets_a_usable_vector():
    v = await HashEmbeddingProvider(16).embed_query("??")
    assert any(v) and abs(sum(x * x for x in v) - 1.0) < 1e-9
