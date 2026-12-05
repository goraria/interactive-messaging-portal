"use client"

import { fetcher, createQuery, defineQuery } from "@/utils/fetcher"


export interface LabResponse {
  authenticated?: boolean
  verifiedBy?: string
  user?: Record<string, unknown>
  token?: Record<string, unknown>
  app?: Record<string, unknown> | null
  error?: string
}

const labQueryKey = ["lab", "auth"] as const

export async function labAuth(): Promise<LabResponse> {
  return fetcher<LabResponse>({
    url: "/internal/lab/auth",
    method: "GET",
    credentials: "include",
    cache: "no-store",
    unwrapData: false,
  })
}

const labService = defineQuery<LabResponse, boolean>({
  queryKey: labQueryKey,
  query: {
    url: "/internal/lab/auth",
    method: "GET",
    credentials: "include",
    cache: "no-store",
    unwrapData: false,
  },
  queryOptions: (enabled: boolean) => ({
    enabled,
    retry: false,
    staleTime: 0,
  }),
})

const useLabQuery = createQuery(labService)

export function useLabAuthQuery(enabled: boolean) {
  return useLabQuery(enabled)
}
