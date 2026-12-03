import bcrypt from "bcryptjs";

export function isValidNewPassword(password: unknown): password is string {
  return typeof password === "string" && password.length >= 8;
}

export function hashNewPassword(password: string): Promise<string> {
  return bcrypt.hash(password, 12);
}
