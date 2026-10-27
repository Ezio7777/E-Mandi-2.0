import { z } from "zod";

export const loginSchema = z.object({
  email: z.string().min(1, "Enter your email").email("Enter a valid email address"),
  password: z.string().min(1, "Enter your password"),
});
export type LoginValues = z.infer<typeof loginSchema>;

const PHONE_RE = /^(\+91)?[6-9]\d{9}$/;
const PHONE_MSG = "Enter a valid 10-digit Indian mobile number";
export const phoneSchema = z.object({
  phone: z.string().regex(PHONE_RE, PHONE_MSG),
});
export const otpSchema = z.object({ code: z.string().regex(/^\d{6}$/, "Enter the 6-digit code") });

/** Matches the backend contract: password 8-128 chars with letters AND digits; ADMIN cannot self-register. */
export const registerSchema = z.object({
  role: z.enum(["farmer", "buyer"], { errorMap: () => ({ message: "Choose Farmer or Buyer" }) }),
  fullName: z.string().trim().min(1, "Enter your full name").max(200, "Name is too long"),
  email: z.string().trim().min(1, "Enter your email").email("Enter a valid email address"),
  password: z
    .string()
    .min(8, "Use at least 8 characters")
    .max(128, "Use at most 128 characters")
    .regex(/[A-Za-z]/, "Include at least one letter")
    .regex(/\d/, "Include at least one number"),
  phone: z.string().trim().optional().refine((v) => !v || PHONE_RE.test(v), PHONE_MSG),
});
export type RegisterValues = z.infer<typeof registerSchema>;
