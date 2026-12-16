import { pino } from "pino";

// Never log request bodies, document text, file names or questions: they belong to the user.
export const log = pino({
  level: process.env["NODE_ENV"] === "test" ? "silent" : "info",
  serializers: {
    err: (err: unknown) =>
      err instanceof Error
        ? // Database errors carry the failing query and its values, so only safe fields are kept.
          {
            name: err.name,
            code: "code" in err ? err.code : undefined,
            message: "query" in err ? "database query failed" : err.message,
            stack: "query" in err ? undefined : err.stack,
            cause: err.cause instanceof Error && "code" in err.cause ? err.cause.code : undefined,
          }
        : { message: "unknown error" },
  },
});
