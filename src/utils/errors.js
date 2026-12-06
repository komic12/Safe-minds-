class AppError extends Error {
  constructor(status, code, message) {
    super(message);
    this.name = "AppError";
    this.status = status;
    this.code = code;
  }
}

function errorHandler(error, request, response, next) {
  if (response.headersSent) return next(error);

  const knownParserError = error.type === "entity.parse.failed" ||
    error.type === "entity.too.large";
  const status = knownParserError
    ? (error.type === "entity.parse.failed" ? 400 : 413)
    : Number.isInteger(error.status) ? error.status : 500;
  const code = knownParserError
    ? (error.type === "entity.parse.failed" ? "invalid_json" : "payload_too_large")
    : error.code || "internal_error";
  const message = knownParserError
    ? (status === 400 ? "The request body must be valid JSON." : "The request body is too large.")
    : error.message;

  if (status >= 500) {
    console.error(JSON.stringify({
      level: "error",
      event: "request_failed",
      requestId: request.id,
      method: request.method,
      path: request.path,
      code,
      errorName: error.name || "Error"
    }));
  }

  response.status(status).json({
    error: {
      code,
      message: status >= 500
        ? "The request could not be completed."
        : message,
      requestId: request.id
    }
  });
}

module.exports = { AppError, errorHandler };
