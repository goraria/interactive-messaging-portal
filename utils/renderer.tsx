export function getStatusMessage(status: number | undefined) {
  if (status === 401) return "Your session has expired";
  if (status === 403)
    return "You do not have permission to perform this action";
  if (status === 404) return "Data not found";
  if (status === 500) return "Internal server error";
  return status ? "Error " + status : "Request failed";
}
