/* =========================================================================
 * server/lib/http.js —— 统一错误与校验中间件
 * ====================================================================== */
'use strict';

class HttpError extends Error {
  constructor(status, message, details) {
    super(message);
    this.status = status;
    this.details = details;
  }
}

function asyncHandler(fn) {
  return function wrapped(req, res, next) {
    Promise.resolve(fn(req, res, next)).catch(next);
  };
}

function validateBody(schema) {
  return function validate(req, res, next) {
    const parsed = schema.safeParse(req.body || {});
    if (!parsed.success) {
      return next(new HttpError(400, '参数校验失败', parsed.error.issues));
    }
    req.body = parsed.data;
    next();
  };
}

function validateIdParam(req, res, next) {
  const value = String(req.params.id || '');
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(value)) {
    return next(new HttpError(400, '无效的资源 id'));
  }
  next();
}

module.exports = { HttpError, asyncHandler, validateBody, validateIdParam };
