import "server-only";
import { z } from "zod";
import { DomainError } from "@/server/domain/errors";

/** A malformed id gets the same 404 as a missing row, so ids cannot be probed. */
export function idOr404(id: string, message: string): string {
  if (!z.uuid().safeParse(id).success) throw new DomainError(404, "NOT_FOUND", message);
  return id;
}
