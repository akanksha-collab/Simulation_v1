import crypto from "node:crypto";
import type { Request, Response, NextFunction } from "express";
import { config } from "./config.js";

export function isAuthEnabled(): boolean {
  return config.appPassword.length > 0;
}

function expectedToken(): string {
  return crypto
    .createHash("sha256")
    .update(`${config.appPassword}:simulation-v1`)
    .digest("hex");
}

export function issueToken(password: string): string | null {
  if (!isAuthEnabled()) return null;
  if (password !== config.appPassword) return null;
  return expectedToken();
}

export function isValidToken(token: string): boolean {
  if (!isAuthEnabled()) return true;
  if (!token) return false;
  const expected = expectedToken();
  if (token.length !== expected.length) return false;
  return crypto.timingSafeEqual(Buffer.from(token), Buffer.from(expected));
}

export function requireAuth(req: Request, res: Response, next: NextFunction): void {
  if (!isAuthEnabled()) {
    next();
    return;
  }

  const header = req.headers.authorization;
  if (!header?.startsWith("Bearer ")) {
    res.status(401).json({ error: "Unauthorized" });
    return;
  }

  const token = header.slice("Bearer ".length);
  if (!isValidToken(token)) {
    res.status(401).json({ error: "Unauthorized" });
    return;
  }

  next();
}
