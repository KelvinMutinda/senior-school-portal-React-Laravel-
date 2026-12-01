import React, { useState } from 'react'
import {
  FeeItem,
  FeeStructureData,
  GRADES,
  TERMS,
  YEARS,
  formatMoney,
  itemTotal,
  termTotal,
  yearTotal,
} from './feeTypes'

interface Props {
  // Connect these to your API later.
  onSave?: (structure: FeeStructureData) => void | Promise<void>
  onPublish?: (structure: FeeStructureData) => void | Promise<void>
}

type View = 0 | 1 | 2 | 'year'

const DEFAULT_ITEMS = ['Tuition', 'Activity', 'Lunch', 'Examination']

const createStructure = (year: number, grade: string): FeeStructureData => ({
  year,
  grade,
  status: 'draft',
  items: DEFAULT_ITEMS.map((name) => ({ id: name.toLowerCase(), name, amounts: [0, 0, 0] })),
})

const newId = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`

const inputClass =
  'w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-emerald-600 focus:outline-none focus:ring-2 focus:ring-emerald-100'

function FeeStructure({ onSave, onPublish }: Props) {
  const [year, setYear] = useState(2027)
  const [grade, setGrade] = useState(GRADES[0])
  const [view, setView] = useState<View>(0)
  // One structure per year + grade, so switching does not lose your work.
  const [records, setRecords] = useState<Record<string, FeeStructureData>>({})
  const [message, setMessage] = useState<{ text: string; error: boolean } | null>(null)
  const [busy, setBusy] = useState(false)

  const key = `${year}|${grade}`
  const structure = records[key] ?? createStructure(year, grade)
  const { items, status } = structure

  const store = (next: FeeStructureData) =>
    setRecords((prev) => ({ ...prev, [`${next.year}|${next.grade}`]: next }))

  // Any edit turns the structure back into a draft.
  const setItems = (next: FeeItem[]) => {
    store({ ...structure, items: next, status: 'draft' })
    setMessage(null)
  }

  const updateName = (id: string, name: string) =>
    setItems(items.map((item) => (item.id === id ? { ...item, name } : item)))

  const updateAmount = (id: string, term: number, value: string) =>
    setItems(
      items.map((item) => {
        if (item.id !== id) return item
        const amounts: FeeItem['amounts'] = [...item.amounts]
        amounts[term] = Math.max(0, Number(value) || 0)
        return { ...item, amounts }
      }),
    )

  const addItem = () => setItems([...items, { id: newId(), name: '', amounts: [0, 0, 0] }])

  const removeItem = (id: string) => {
    if (window.confirm('Remove this fee item from all three terms?')) {
      setItems(items.filter((item) => item.id !== id))
    }
  }

  const copyToAllTerms = (term: number) => {
    if (!window.confirm(`Replace the other terms with the ${TERMS[term]} amounts?`)) return
    setItems(
      items.map((item) => {
        const amount = item.amounts[term]
        return { ...item, amounts: [amount, amount, amount] }
      }),
    )
  }

  const validate = () => {
    const names = items.map((item) => item.name.trim().toLowerCase())
    if (names.some((name) => !name)) return 'Every fee item needs a name.'
    if (new Set(names).size !== names.length) return 'Fee item names must be unique.'
    if (yearTotal(items) <= 0) return 'Enter at least one amount.'
    return null
  }

  const submit = async (publish: boolean) => {
    const problem = validate()
    if (problem) {
      setMessage({ text: problem, error: true })
      return
    }
    const next: FeeStructureData = { ...structure, status: publish ? 'published' : 'draft' }
    setBusy(true)
    try {
      await (publish ? onPublish : onSave)?.(next)
      store(next)
      setMessage({
        text: publish ? `Published. ${grade} learners can now see it.` : 'Draft saved.',
        error: false,
      })
    } catch {
      setMessage({ text: 'Something went wrong. Please try again.', error: true })
    } finally {
      setBusy(false)
    }
  }

  const tabs: { id: View; label: string; total: number }[] = [
    ...TERMS.map((label, i) => ({ id: i as View, label, total: termTotal(items, i) })),
    { id: 'year', label: 'Yearly', total: yearTotal(items) },
  ]

  return (
    <div className="mx-auto max-w-5xl space-y-6 p-4 sm:p-6">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold text-slate-900">Fee Structure</h1>
          <p className="text-sm text-slate-500">Set termly fees. Yearly totals are calculated for you.</p>
        </div>
        <span
          className={`rounded-full px-3 py-1 text-xs font-medium ${
            status === 'published' ? 'bg-emerald-100 text-emerald-800' : 'bg-amber-100 text-amber-800'
          }`}
        >
          {status === 'published' ? 'Published' : 'Draft'}
        </span>
      </header>

      <fieldset disabled={busy} className="min-w-0 space-y-6">
        <div className="grid gap-4 sm:grid-cols-2">
          <label className="text-sm font-medium text-slate-700">
            Academic year
            <select
              className={`${inputClass} mt-1`}
              value={year}
              onChange={(e) => {
                setYear(Number(e.target.value))
                setMessage(null)
              }}
            >
              {YEARS.map((y) => (
                <option key={y} value={y}>{y}</option>
              ))}
            </select>
          </label>
          <label className="text-sm font-medium text-slate-700">
            Grade / Class
            <select
              className={`${inputClass} mt-1`}
              value={grade}
              onChange={(e) => {
                setGrade(e.target.value)
                setMessage(null)
              }}
            >
              {GRADES.map((g) => (
                <option key={g} value={g}>{g}</option>
              ))}
            </select>
          </label>
        </div>

        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          {tabs.map((tab) => (
            <button
              key={tab.label}
              type="button"
              aria-pressed={view === tab.id}
              onClick={() => setView(tab.id)}
              className={`rounded-xl border p-4 text-left transition ${
                view === tab.id
                  ? 'border-emerald-600 bg-emerald-50'
                  : 'border-slate-200 bg-white hover:border-slate-300'
              }`}
            >
              <span className="block text-sm text-slate-500">{tab.label}</span>
              <span className="block text-lg font-semibold text-slate-900">{formatMoney(tab.total)}</span>
            </button>
          ))}
        </div>

        <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
          {view === 'year' ? (
            <table className="w-full text-sm">
              <thead className="bg-slate-50 text-slate-600">
                <tr>
                  <th className="px-4 py-3 text-left font-medium">Fee item</th>
                  {TERMS.map((term) => (
                    <th key={term} className="px-4 py-3 text-right font-medium">{term}</th>
                  ))}
                  <th className="px-4 py-3 text-right font-medium">Year total</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-slate-800">
                {items.map((item) => (
                  <tr key={item.id}>
                    <td className="px-4 py-3">{item.name || 'Unnamed item'}</td>
                    {item.amounts.map((amount, i) => (
                      <td key={i} className="whitespace-nowrap px-4 py-3 text-right">{formatMoney(amount)}</td>
                    ))}
                    <td className="whitespace-nowrap px-4 py-3 text-right font-medium">
                      {formatMoney(itemTotal(item))}
                    </td>
                  </tr>
                ))}
              </tbody>
              <tfoot className="border-t border-slate-200 bg-slate-50 font-semibold text-slate-900">
                <tr>
                  <td className="px-4 py-3">Total</td>
                  {TERMS.map((term, i) => (
                    <td key={term} className="whitespace-nowrap px-4 py-3 text-right">
                      {formatMoney(termTotal(items, i))}
                    </td>
                  ))}
                  <td className="whitespace-nowrap px-4 py-3 text-right">{formatMoney(yearTotal(items))}</td>
                </tr>
              </tfoot>
            </table>
          ) : (
            <div className="space-y-3 p-4">
              {items.map((item) => (
                <div key={item.id} className="flex flex-col gap-2 sm:flex-row sm:items-center">
                  <input
                    className={inputClass}
                    aria-label="Fee item name"
                    placeholder="Fee item, e.g. Transport"
                    value={item.name}
                    onChange={(e) => updateName(item.id, e.target.value)}
                  />
                  <input
                    className={`${inputClass} text-right sm:w-48`}
                    type="number"
                    min="0"
                    inputMode="decimal"
                    aria-label={`${item.name || 'Item'} amount for ${TERMS[view]}`}
                    placeholder="0"
                    value={item.amounts[view] || ''}
                    onChange={(e) => updateAmount(item.id, view, e.target.value)}
                  />
                  <button
                    type="button"
                    onClick={() => removeItem(item.id)}
                    className="self-end rounded-lg px-3 py-2 text-sm text-red-600 hover:bg-red-50 sm:self-auto"
                  >
                    Remove
                  </button>
                </div>
              ))}
              {items.length === 0 && <p className="text-sm text-slate-500">No fee items yet.</p>}
              <div className="flex flex-wrap justify-between gap-2 pt-2">
                <button type="button" onClick={addItem} className="text-sm font-medium text-emerald-700 hover:underline">
                  + Add fee item
                </button>
                <button type="button" onClick={() => copyToAllTerms(view)} className="text-sm text-slate-600 hover:underline">
                  Copy {TERMS[view]} to all terms
                </button>
              </div>
            </div>
          )}
        </div>

        {message && (
          <p role="status" className={`text-sm ${message.error ? 'text-red-600' : 'text-emerald-700'}`}>
            {message.text}
          </p>
        )}

        <div className="flex justify-end gap-3">
          <button
            type="button"
            onClick={() => submit(false)}
            className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
          >
            Save draft
          </button>
          <button
            type="button"
            onClick={() => submit(true)}
            className="rounded-lg bg-emerald-700 px-4 py-2 text-sm font-medium text-white hover:bg-emerald-800 disabled:opacity-50"
          >
            Publish to learners
          </button>
        </div>
      </fieldset>
    </div>
  )
}

export default FeeStructure