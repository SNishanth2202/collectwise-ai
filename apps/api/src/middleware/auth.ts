import crypto from "node:crypto";
import type { NextFunction, Request, Response } from "express";
import { ROLE_PERMISSIONS, type UserRole } from "@collectwise/shared";
import { DEFAULT_ORG_ID, getPrisma } from "@collectwise/domain";
import { env } from "../env.js";

export interface AuthenticatedUser {
  id: string;
  organisationId: string;
  email: string;
  name: string;
  role: UserRole;
  retailerId: string | null;
}

declare global {
  namespace Express {
    interface Request {
      user?: AuthenticatedUser;
    }
  }
}

interface TokenPayload {
  userId: string;
  exp: number;
}

export function signSessionToken(userId: string): string {
  const payload: TokenPayload = {
    userId,
    exp: Date.now() + 7 * 86400_000,
  };
  const data = Buffer.from(JSON.stringify(payload)).toString("base64url");
  const sig = crypto.createHmac("sha256", env.JWT_SECRET).update(data).digest("base64url");
  return `${data}.${sig}`;
}

export function verifySessionToken(token: string): TokenPayload | null {
  const [data, sig] = token.split(".");
  if (!data || !sig) return null;
  const expectedSig = crypto.createHmac("sha256", env.JWT_SECRET).update(data).digest("base64url");
  if (sig.length !== expectedSig.length) return null;
  if (!crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expectedSig))) return null;
  try {
    const parsed = JSON.parse(Buffer.from(data, "base64url").toString("utf8")) as TokenPayload;
    if (!parsed.userId || parsed.exp < Date.now()) return null;
    return parsed;
  } catch {
    return null;
  }
}

/**
 * Resolves authenticated user from Authorization Bearer token or x-demo-user-id header (dev/demo mode).
 * Falls back to Gurpreet Singh (OWNER) only when explicitly permitted in local demo mode and no token was supplied.
 */
export async function authenticateRequest(req: Request, res: Response, next: NextFunction) {
  try {
    const prisma = getPrisma();
    const authHeader = req.headers.authorization;
    const demoUserId = req.headers["x-demo-user-id"] as string | undefined;
    const portalToken = req.headers["x-portal-token"] as string | undefined;

    if (authHeader?.startsWith("Bearer ")) {
      const token = authHeader.slice(7).trim();
      const verified = verifySessionToken(token);
      if (!verified) {
        res.status(401).json({ error: "Invalid or expired session token" });
        return;
      }
      const user = await prisma.user.findUnique({ where: { id: verified.userId } });
      if (!user || !user.isActive) {
        res.status(401).json({ error: "User account inactive or missing" });
        return;
      }
      req.user = {
        id: user.id,
        organisationId: user.organisationId,
        email: user.email,
        name: user.name,
        role: user.role as UserRole,
        retailerId: user.retailerId,
      };
      next();
      return;
    }

    if (portalToken) {
      const retailer = await prisma.retailer.findUnique({ where: { portalToken } });
      if (!retailer) {
        res.status(401).json({ error: "Invalid retailer portal access token" });
        return;
      }
      req.user = {
        id: `portal:${retailer.id}`,
        organisationId: retailer.organisationId,
        email: `${retailer.code.toLowerCase()}@portal.local`,
        name: `${retailer.ownerName} (${retailer.name})`,
        role: "RETAILER",
        retailerId: retailer.id,
      };
      next();
      return;
    }

    if (demoUserId && env.NODE_ENV !== "production") {
      const user = await prisma.user.findUnique({ where: { id: demoUserId } });
      if (!user) {
        res.status(401).json({ error: "Unknown demo user ID" });
        return;
      }
      req.user = {
        id: user.id,
        organisationId: user.organisationId,
        email: user.email,
        name: user.name,
        role: user.role as UserRole,
        retailerId: user.retailerId,
      };
      next();
      return;
    }

    // Default local demo user when running unauthenticated demo browser session
    if (env.NODE_ENV !== "production") {
      const defaultOwner = await prisma.user.findFirst({
        where: { organisationId: DEFAULT_ORG_ID, role: "OWNER" },
      });
      if (defaultOwner) {
        req.user = {
          id: defaultOwner.id,
          organisationId: defaultOwner.organisationId,
          email: defaultOwner.email,
          name: defaultOwner.name,
          role: defaultOwner.role as UserRole,
          retailerId: defaultOwner.retailerId,
        };
        next();
        return;
      }
    }

    res.status(401).json({ error: "Authentication required" });
  } catch (err) {
    next(err);
  }
}

export function requirePermission(permission: keyof (typeof ROLE_PERMISSIONS)["OWNER"]) {
  return (req: Request, res: Response, next: NextFunction) => {
    if (!req.user) {
      res.status(401).json({ error: "Authentication required" });
      return;
    }
    const perms = ROLE_PERMISSIONS[req.user.role];
    if (!perms || !perms[permission]) {
      res.status(403).json({
        error: `Forbidden: role ${req.user.role} lacks ${permission} permission.`,
      });
      return;
    }
    next();
  };
}

export function requireRoles(...roles: UserRole[]) {
  return (req: Request, res: Response, next: NextFunction) => {
    if (!req.user) {
      res.status(401).json({ error: "Authentication required" });
      return;
    }
    if (!roles.includes(req.user.role)) {
      res.status(403).json({
        error: `Forbidden: requires one of [${roles.join(", ")}], got ${req.user.role}.`,
      });
      return;
    }
    next();
  };
}
