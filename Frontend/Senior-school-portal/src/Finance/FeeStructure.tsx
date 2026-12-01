import { useState } from 'react'

import {
  type FeeItem,
  type FeeStructureData,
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
    <>
      <div className="fs-head">
        <p className="ss-muted">Set termly fees. Yearly totals are calculated for you.</p>
        <span className={`ss-tag ${status === 'published' ? 'ok' : 'warn'}`}>
          {status === 'published' ? 'Published' : 'Draft'}
        </span>
      </div>

      <fieldset disabled={busy} className="fs-body">
        <div className="fs-filters">
          <label className="ss-lab">
            Academic year
            <select className="ss-input" value={year} onChange={(e) => { setYear(Number(e.target.value)); setMessage(null) }}>
              {YEARS.map((y) => <option key={y} value={y}>{y}</option>)}
            </select>
          </label>
          <label className="ss-lab">
            Grade
            <select className="ss-input" value={grade} onChange={(e) => { setGrade(e.target.value); setMessage(null) }}>
              {GRADES.map((g) => <option key={g} value={g}>{g}</option>)}
            </select>
          </label>
        </div>

        <div className="fs-tabs">
          {tabs.map((tab) => (
            <button key={tab.label} type="button" aria-pressed={view === tab.id} onClick={() => setView(tab.id)}
              className="ss-card fs-tab">
              <small>{tab.label}</small>
              <b>{formatMoney(tab.total)}</b>
            </button>
          ))}
        </div>

        <article className="ss-card ss-panel">
          {view === 'year' ? (
            <div className="fs-scroll">
              <table className="ss-table">
                <thead>
                  <tr>
                    <th>Fee item</th>
                    {TERMS.map((term) => <th key={term} className="fs-num">{term}</th>)}
                    <th className="fs-num">Year total</th>
                  </tr>
                </thead>
                <tbody>
                  {items.map((item) => (
                    <tr key={item.id}>
                      <td>{item.name || 'Unnamed item'}</td>
                      {item.amounts.map((amount, i) => <td key={i} className="fs-num">{formatMoney(amount)}</td>)}
                      <td className="fs-num"><strong>{formatMoney(itemTotal(item))}</strong></td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr>
                    <th>Total</th>
                    {TERMS.map((term, i) => <th key={term} className="fs-num">{formatMoney(termTotal(items, i))}</th>)}
                    <th className="fs-num">{formatMoney(yearTotal(items))}</th>
                  </tr>
                </tfoot>
              </table>
            </div>
          ) : (
            <div className="fs-rows">
              {items.map((item) => (
                <div key={item.id} className="fs-row">
                  <input className="ss-input" aria-label="Fee item name" placeholder="Fee item, e.g. Transport"
                    value={item.name} onChange={(e) => updateName(item.id, e.target.value)} />
                  <input className="ss-input fs-amount" type="number" min="0" inputMode="decimal" placeholder="0"
                    aria-label={`${item.name || 'Item'} amount for ${TERMS[view]}`}
                    value={item.amounts[view] || ''} onChange={(e) => updateAmount(item.id, view, e.target.value)} />
                  <button type="button" className="ss-btn ss-btn-sm" onClick={() => removeItem(item.id)}>Remove</button>
                </div>
              ))}
              {items.length === 0 && <p className="ss-empty">No fee items yet.</p>}
              <div className="fs-between">
                <button type="button" className="ss-link-btn" onClick={addItem}>+ Add fee item</button>
                <button type="button" className="ss-link-btn" onClick={() => copyToAllTerms(view)}>
                  Copy {TERMS[view]} to all terms
                </button>
              </div>
            </div>
          )}
        </article>

        {message && (
          <p role="status" className={message.error ? 'ss-field-err' : 'ss-sent'}>{message.text}</p>
        )}

        <div className="ss-btn-row fs-end">
          <button type="button" className="ss-btn" onClick={() => submit(false)}>Save draft</button>
          <button type="button" className="ss-btn ss-btn-primary" onClick={() => submit(true)}>Publish to learners</button>
        </div>
      </fieldset>
    </>
  )
}

export default FeeStructure