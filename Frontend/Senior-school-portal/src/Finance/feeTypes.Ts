export const TERMS = ['Term 1', 'Term 2', 'Term 3'] as const

// Change these to match your school.
export const GRADES = ['Grade 1', 'Grade 2', 'Grade 3', 'Grade 4', 'Grade 5', 'Grade 6', 'Grade 7', 'Grade 8', 'Grade 9']
export const YEARS = [2026, 2027, 2028]

export interface FeeItem {
  id: string
  name: string
  amounts: [number, number, number] // Term 1, Term 2, Term 3
}

export interface FeeStructureData {
  year: number
  grade: string
  status: 'draft' | 'published'
  items: FeeItem[]
}

export const termTotal = (items: FeeItem[], term: number) =>
  items.reduce((sum, item) => sum + item.amounts[term], 0)

export const itemTotal = (item: FeeItem) =>
  item.amounts.reduce((sum, amount) => sum + amount, 0)

export const yearTotal = (items: FeeItem[]) =>
  items.reduce((sum, item) => sum + itemTotal(item), 0)

const currency = new Intl.NumberFormat('en-KE', {
  style: 'currency',
  currency: 'KES',
  maximumFractionDigits: 2,
})

export const formatMoney = (amount: number) => currency.format(amount)