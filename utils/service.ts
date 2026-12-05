export interface ServiceError extends Error {
  statusCode: number
  code: string
  upstreamStatus?: number
  upstreamCode?: string
  retryAfterSeconds?: number
}

export function createServiceError(
  statusCode: number,
  code: string,
  upstream?: { status: number; code?: string; retryAfterSeconds?: number }
) {
  const error = new Error(code) as ServiceError
  error.statusCode = statusCode
  error.code = code
  if (upstream) {
    error.upstreamStatus = upstream.status
    error.upstreamCode = upstream.code
    error.retryAfterSeconds = upstream.retryAfterSeconds
  }
  return error
}
