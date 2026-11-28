export type CurrencyCode =
  | 'USD'
  | 'EUR'
  | 'GBP'
  | 'NGN'
  | 'KES'
  | 'GHS'
  | 'ZAR'

export interface BusinessProfile {
  name: string
  address: string
  email: string
  phone: string
  website: string
  taxId: string
  currency: CurrencyCode
  defaultTaxRatePercent: number
  paymentTermsDays: number
  paymentInstructions: string
  footerNote: string
  invoicePrefix: string
  receiptPrefix: string
}

export interface InvoiceLine {
  id: string
  description: string
  quantity: number
  unitPriceMinor: number
  taxPercent?: number
}

export interface InvoiceDraft {
  id: string
  number: string
  currency: CurrencyCode
  issueDate: string
  dueDate: string
  customerName: string
  customerEmail: string
  customerPhone: string
  customerAddress: string
  lines: InvoiceLine[]
  discountPercent: number
  shippingMinor: number
  notes: string
  terms: string
  amountPaidMinor: number
}

export interface AppState {
  business: BusinessProfile
  invoice: InvoiceDraft
  hasSeenNotice: boolean
}
