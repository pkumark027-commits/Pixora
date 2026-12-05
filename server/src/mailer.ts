import nodemailer from "nodemailer";
import { config } from "./config.js";
import { HttpError } from "./middleware.js";

export async function sendAccountEmail(to: string, subject: string, text: string) {
  if (!config.EMAIL_USER || !config.EMAIL_PASS) {
    throw new HttpError(503, "Email delivery is not configured on this server.");
  }
  const transporter = nodemailer.createTransport({
    service: "gmail",
    auth: { user: config.EMAIL_USER, pass: config.EMAIL_PASS }
  });
  try {
    await transporter.sendMail({ from: config.EMAIL_USER, to, subject, text });
  } catch {
    throw new HttpError(502, "Pixora could not send that email. Check the email service configuration.");
  }
}
