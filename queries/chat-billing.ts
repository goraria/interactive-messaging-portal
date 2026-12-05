"use client"
import { fetcher } from "@/utils/fetcher"
export interface ChatPlan {
  id: string
  name: string
  plans: {
    id: string
    name: string
    prices: {
      id: string
      currency: string
      unitAmount: number
      interval: string
    }[]
  }[]
}
export interface ChatInvoice {
  id: string
  status: string
  currency: string
  amountDue: number
}
export interface ChatSubscription {
  id: string
  status: string
  cancelAtPeriodEnd: boolean
}
export interface ChatPayment {
  id: string
  status: string
  amount: number
  currency: string
  referenceId: string
}
export interface ChatCheckout {
  checkout?: { url?: string; clientSecret?: string; publishableKey?: string }
  payment?: { id: string }
}
export async function chatBillingSnapshot(offset = 0) {
  const [catalog, subscriptions, invoices, payments, entitlements] =
    await Promise.all([
      fetcher<ChatPlan[]>({
        url: "/external/billing/catalog",
        baseURL: null,
        query: { application: "chat", limit: 50, offset: 0 },
      }),
      fetcher<ChatSubscription[]>({
        url: "/external/billing/subscription",
        baseURL: null,
        query: { limit: 20, offset },
      }),
      fetcher<ChatInvoice[]>({
        url: "/external/billing/invoice",
        baseURL: null,
        query: { limit: 20, offset },
      }),
      fetcher<ChatPayment[]>({
        url: "/external/payment",
        baseURL: null,
        query: { limit: 20, offset, referenceType: "invoice" },
      }),
      fetcher<{ featureKey?: string; value: unknown }[]>({
        url: "/external/billing/entitlement",
        baseURL: null,
        query: { application: "chat" },
      }),
    ])
  return { catalog, subscriptions, invoices, payments, entitlements }
}
export async function chatSubscribe(priceId: string) {
  return fetcher({
    url: "/external/billing/subscription",
    baseURL: null,
    method: "POST",
    body: { priceId, quantity: 1 },
  })
}
export async function chatCancelSubscription(id: string, resume: boolean) {
  return fetcher({
    url: `/external/billing/subscription/${id}/${resume ? "resume" : "cancel"}`,
    baseURL: null,
    method: "POST",
    body: { atPeriodEnd: true },
  })
}
export async function chatPayInvoice(id: string, provider: string) {
  return fetcher<ChatCheckout>({
    url: `/external/billing/invoice/${id}/payment`,
    baseURL: null,
    method: "POST",
    headers: { "Idempotency-Key": `chat-invoice:${id}:${provider}` },
    body: { provider, returnUrl: window.location.origin + "/billing" },
    unwrapData: false,
  })
}
export async function chatReconcileInvoice(id: string, paymentId: string) {
  return fetcher({
    url: `/external/billing/invoice/${id}/reconcile`,
    baseURL: null,
    method: "POST",
    body: { paymentId },
  })
}
