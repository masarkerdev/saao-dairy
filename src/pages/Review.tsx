import { useEffect, useMemo, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import Icon, { Avatar } from '../components/Icon'
import { useAuth } from '../lib/auth'
import { listForReview } from '../lib/review'
import type { ReviewRow } from '../lib/review'
import { MONTHS, daysBetween, fmtDayMonth, monthOf, monthTitle, nextMonth, periodOf, toISO, todayISO } from '../lib/period'
import type { Month } from '../lib/period'
import { STATUS_LABEL, bn, groupByMonth } from '../lib/schedules'
import type { MonthGroup, Status } from '../lib/schedules'
import { isDeveloper } from '../types'

type Tab = Exclude<Status, 'draft'> | 'all'
type Sort = 'new' | 'old' | 'first'
interface Item { g: MonthGroup; row: ReviewRow }

const TAB_ORDER: Tab[] = ['submitted', 'forwarded', 'returned', 'approved', 'all']
const TAB_TEXT: Record<Tab, string> = {
  submitted: 'যাচাইয়ের অপেক্ষায়',
  forwarded: 'উপজেলা কৃষি অফিসারের কাছে',
  returned: 'ফেরত দেওয়া',
  approved: 'অনুমোদিত',
  all: 'সব সূচি',
}
const TAB_TONE: Record<Tab, string> = { submitted: 'warn', forwarded: 'info', returned: 'bad', approved: 'good', all: '' }
const isTab = (v: string | null): v is Tab => !!v && (TAB_ORDER as string[]).includes(v)
const dayOf = (ts: string) => toISO(new Date(ts))

function ago(ts: string | null | undefined) {
  if (!ts) return ''
  const d = daysBetween(dayOf(ts), todayISO())
  return d <= 0 ? 'আজ' : d === 1 ? 'গতকাল' : `${bn(d)} দিন আগে`
}

// সূচি পর্যালোচনা: কো-এডমিন যাচাই করেন, উপজেলা কৃষি অফিসার অনুমোদন দেন, ডেভেলপার সব দেখেন
export default function Review() {
  const { profile } = useAuth()
  const isAdmin = profile?.role === 'admin'
  const dev = isDeveloper(profile?.role)
  const myTab: Tab | null = dev ? null : isAdmin ? 'forwarded' : 'submitted'
  const [sp, setSp] = useSearchParams()
  const tab: Tab = isTab(sp.get('tab')) ? (sp.get('tab') as Tab) : myTab ?? 'all'
  const year = Number(sp.get('y')) || 0 // ০ = সব বছর
  const month = Number(sp.get('m')) || 0 // ০ = সব মাস
  const [rows, setRows] = useState<ReviewRow[] | null>(null)
  const [error, setError] = useState('')
  const [q, setQ] = useState('')
  const [sort, setSort] = useState<Sort>('new')

  function setParam(changes: Record<string, string | number | null>) {
    const next = new URLSearchParams(sp)
    for (const [k, v] of Object.entries(changes)) {
      if (v === null || v === 0 || v === '') next.delete(k)
      else next.set(k, String(v))
    }
    setSp(next, { replace: true })
  }

  useEffect(() => {
    if (!profile) return
    let alive = true
    setRows(null)
    setError('')
    listForReview('all', profile.id)
      .then((r) => alive && setRows(r))
      .catch(() => alive && setError('তালিকা লোড করা যায়নি। ইন্টারনেট দেখে আবার চেষ্টা করুন।'))
    return () => { alive = false }
  }, [profile])

  // মাসে একবার জমা: একই এসএএও-ব্লক-মাসের দুই পক্ষ মিলে একটি সারি; অবস্থা দুই পক্ষ মিলিয়ে
  const items = useMemo<Item[]>(() => {
    if (!rows) return []
    const byId = new Map(rows.map((r) => [r.id, r]))
    return groupByMonth(rows)
      .filter((g) => g.status !== 'draft')
      .map((g) => ({ g, row: byId.get(g.main.id)! }))
  }, [rows])

  const years = useMemo(() => {
    const now = periodOf(todayISO()).year
    return [...new Set([now, ...items.map((i) => i.g.month.year)])].sort((a, b) => b - a)
  }, [items])

  // মাস/বছর ও খোঁজা দিয়ে ছাঁকা (অবস্থার ঘরের সংখ্যা এই ছাঁকা তালিকা থেকে)
  const inRange = useMemo(() => {
    const t = q.trim().toLowerCase()
    return items.filter(({ g, row }) => {
      if (year && g.month.year !== year) return false
      if (month && g.month.month !== month) return false
      if (!t) return true
      return [row.owner?.full_name, g.block, row.owner?.block_name, row.owner?.union_name, row.owner?.mobile, monthTitle(g.month)]
        .some((v) => (v ?? '').toLowerCase().includes(t))
    })
  }, [items, year, month, q])

  const counts = useMemo(() => {
    const c: Record<Tab, number> = { submitted: 0, forwarded: 0, returned: 0, approved: 0, all: inRange.length }
    for (const { g } of inRange) if (g.status !== 'draft') c[g.status]++
    return c
  }, [inRange])

  const shown = useMemo(() => {
    const list = inRange.filter(({ g }) => tab === 'all' || g.status === tab)
    const sub = (i: Item) => i.row.submitted_at ?? '9999'
    return [...list].sort((a, b) => {
      const ma = a.g.main.start_date.slice(0, 7)
      const mb = b.g.main.start_date.slice(0, 7)
      if (ma !== mb) return (sort === 'old' ? ma < mb : ma > mb) ? -1 : 1
      if (sort === 'first') return sub(a) < sub(b) ? -1 : 1
      return (a.row.owner?.full_name ?? '').localeCompare(b.row.owner?.full_name ?? '', 'bn')
    })
  }, [inRange, tab, sort])

  // মাস ধরে ভাগ
  const sections = useMemo(() => {
    const out: { m: Month; list: Item[] }[] = []
    for (const it of shown) {
      const last = out[out.length - 1]
      if (last && last.m.year === it.g.month.year && last.m.month === it.g.month.month) last.list.push(it)
      else out.push({ m: it.g.month, list: [it] })
    }
    return out
  }, [shown])

  const now = monthOf(periodOf(todayISO()))
  const coming = nextMonth(now)
  const quick: { label: string; m: Month }[] = [{ label: 'চলতি মাস', m: now }, { label: 'পরের মাস', m: coming }]
  const filtered = !!(year || month || q.trim())
  const actionText = (s: Status) =>
    isAdmin && s === 'forwarded' ? 'অনুমোদন দিন' : !isAdmin && !dev && s === 'submitted' ? 'যাচাই করুন' : 'খুলুন'

  return (
    <div className="page narrow review">
      <header className="page-head">
        <div>
          <h1>সূচি পর্যালোচনা</h1>
          <p className="muted small" style={{ margin: '2px 0 0' }}>
            {dev ? 'সব এসএএও-র জমা পড়া মাসিক সূচি।'
              : isAdmin ? 'কো-এডমিন যাচাই করে পাঠানো সূচি খুলে অনুমোদন দিন, বা মন্তব্যসহ ফেরত দিন।'
                : 'এসএএও-দের জমা দেওয়া সূচি খুলে যাচাই করুন, তারপর উপজেলা কৃষি অফিসারের কাছে পাঠান বা মন্তব্যসহ ফেরত দিন।'}
          </p>
        </div>
      </header>

      <div className="rv-tiles" role="tablist" aria-label="অবস্থা">
        {TAB_ORDER.map((k) => (
          <button key={k} type="button" role="tab" aria-selected={tab === k}
            className={`rv-tile ${TAB_TONE[k]}${tab === k ? ' sel' : ''}`} onClick={() => setParam({ tab: k === myTab ? null : k })}>
            <b>{rows ? bn(counts[k]) : '–'}</b>
            <span>{TAB_TEXT[k]}</span>
            {k === myTab && <em>আপনার কাজ</em>}
          </button>
        ))}
      </div>

      <section className="card rv-filters">
        <div className="rv-frow">
          <label className="rv-sel">
            <span>বছর</span>
            <select value={year} onChange={(e) => setParam({ y: Number(e.target.value) })}>
              <option value={0}>সব বছর</option>
              {years.map((y) => <option key={y} value={y}>{bn(y)}</option>)}
            </select>
          </label>
          <label className="rv-sel">
            <span>মাস</span>
            <select value={month} onChange={(e) => setParam({ m: Number(e.target.value) })}>
              <option value={0}>সব মাস</option>
              {MONTHS.map((name, i) => <option key={name} value={i + 1}>{name}</option>)}
            </select>
          </label>
          <label className="rv-sel">
            <span>সাজানো</span>
            <select value={sort} onChange={(e) => setSort(e.target.value as Sort)}>
              <option value="new">নতুন মাস আগে</option>
              <option value="old">পুরোনো মাস আগে</option>
              <option value="first">মাসের ভেতরে আগে জমা আগে</option>
            </select>
          </label>
        </div>
        <div className="rv-frow">
          <span className="finput rv-search">
            <Icon name="search" size={16} />
            <input type="search" placeholder="নাম, ব্লক, ইউনিয়ন বা মোবাইল দিয়ে খুঁজুন" value={q} onChange={(e) => setQ(e.target.value)} aria-label="খুঁজুন" />
          </span>
          <div className="rv-quick">
            {quick.map(({ label, m }) => {
              const on = year === m.year && month === m.month
              return (
                <button key={label} type="button" className={'chip' + (on ? ' on' : '')} onClick={() => setParam(on ? { y: null, m: null } : { y: m.year, m: m.month })}>
                  {label} <small>{MONTHS[m.month - 1]}</small>
                </button>
              )
            })}
            {filtered && (
              <button type="button" className="chip ghostchip" onClick={() => { setQ(''); setParam({ y: null, m: null }) }}>
                <Icon name="x" size={13} /> ছাঁকনি মুছুন
              </button>
            )}
          </div>
        </div>
      </section>

      {error && <p className="form-err">{error}</p>}
      {!rows && !error && <div className="card rv-loading"><span className="spin" /> লোড হচ্ছে…</div>}

      {rows && shown.length === 0 && (
        <div className="card empty">
          <Icon name={tab === myTab ? 'check' : 'search'} size={30} />
          <strong>{tab === myTab && !filtered ? 'আপনার কাছে এখন কোনো সূচি অপেক্ষায় নেই' : 'এই তালিকায় কিছু নেই'}</strong>
          <span>
            {[year ? bn(year) : '', month ? MONTHS[month - 1] : ''].filter(Boolean).join(' ') || 'সব মাস'} · {TAB_TEXT[tab]}
          </span>
          {tab !== 'all' && counts.all > 0 && (
            <button type="button" className="ghost sm" onClick={() => setParam({ tab: 'all' })}>সব সূচি দেখুন ({bn(counts.all)}টি)</button>
          )}
        </div>
      )}

      {sections.map(({ m, list }) => (
        <section key={`${m.year}-${m.month}`} className="rv-month">
          <h2 className="rv-mhead">
            <Icon name="calendar" size={17} /> {monthTitle(m)}
            <span className="muted small">{bn(list.length)}টি সূচি</span>
          </h2>
          <ul className="rv-list">
            {list.map(({ g, row }) => {
              const block = g.block || row.owner?.block_name || ''
              const both = !!(g.first && g.second)
              const mine = g.status === myTab
              return (
                <li key={g.key} className={'rv-item' + (mine ? ' mine' : '')}>
                  <Link to={`/schedules/${g.main.id}`} className="rv-main">
                    <Avatar name={row.owner?.full_name ?? '?'} size={42} />
                    <span className="rv-who">
                      <strong>{row.owner?.full_name ?? 'অজানা'}</strong>
                      <span className="rv-meta">
                        {block && <span><Icon name="map" size={13} /> {block} ব্লক</span>}
                        {g.extra && <span className="badge xc">অতিরিক্ত দায়িত্ব</span>}
                        {row.owner?.union_name && <span>{row.owner.union_name} ইউনিয়ন</span>}
                      </span>
                      <span className="rv-meta muted">
                        {row.submitted_at
                          ? <span><Icon name="clock" size={13} /> জমা {fmtDayMonth(dayOf(row.submitted_at))} ({ago(row.submitted_at)})</span>
                          : <span>জমার তারিখ নেই</span>}
                        {!both && <span className="warn-text">এক পক্ষ নেই</span>}
                      </span>
                    </span>
                  </Link>
                  <div className="rv-side">
                    <span className={`badge st-${g.status}`}>{STATUS_LABEL[g.status]}</span>
                    <div className="rv-acts">
                      {row.owner?.mobile && (
                        <a className="icon-btn" href={`tel:${row.owner.mobile}`} title={`কল করুন: ${bn(row.owner.mobile)}`} aria-label={`${row.owner.full_name}-কে কল করুন`}>
                          <Icon name="phone" size={16} />
                        </a>
                      )}
                      <Link to={`/schedules/${g.main.id}`} className={'btn sm' + (mine ? '' : ' ghost')}>
                        {actionText(g.status)} <Icon name="right" size={14} />
                      </Link>
                    </div>
                  </div>
                </li>
              )
            })}
          </ul>
        </section>
      ))}

      {rows && shown.length > 0 && <p className="muted small rv-total">মোট {bn(shown.length)}টি মাসিক সূচি দেখানো হচ্ছে</p>}
    </div>
  )
}
