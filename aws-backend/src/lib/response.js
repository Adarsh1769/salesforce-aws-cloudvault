/**
 * Standardized API Gateway HTTP response builders with CORS and security headers.
 */

export function buildCorsHeaders(allowedOrigin = process.env.ALLOWED_ORIGIN || '*') {
  return {
    'Access-Control-Allow-Origin': allowedOrigin,
    'Access-Control-Allow-Headers':
      'Content-Type,X-Amz-Date,Authorization,X-Api-Key,X-Amz-Security-Token',
    'Access-Control-Allow-Methods': 'GET,POST,DELETE,OPTIONS',
    'Content-Type': 'application/json',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff'
  };
}

export function jsonResponse(statusCode, payload, allowedOrigin) {
  return {
    statusCode,
    headers: buildCorsHeaders(allowedOrigin),
    body: JSON.stringify(payload)
  };
}

export function errorResponse(statusCode, code, message, details = undefined, allowedOrigin) {
  const body = {
    error: {
      code,
      message,
      ...(details ? { details } : {})
    }
  };
  return jsonResponse(statusCode, body, allowedOrigin);
}
