// Shared controls in BSP-1's style (BSP-1: Sources/BSP1/Components/Controls.swift).

import type { ComponentChildren } from 'preact'
import { useState, useEffect, useRef } from 'preact/hooks'
import type { PatchValue } from '../core/types'
import { pictureURL, type PictureKind } from '../canvas/pictures'

/** The value shared by every selected object, or null when they differ. */
export function common<T>(values: T[]): T | null {
  if (!values.length) return null
  return values.every((v) => v === values[0]) ? values[0] : null
}

export function Section(props: { title: string; children: ComponentChildren; right?: ComponentChildren }) {
  return (
    <section class="section">
      <header><span class="label">{props.title}</span>{props.right}</header>
      {props.children}
    </section>
  )
}

export function Button(props: { children: ComponentChildren; onClick: () => void; primary?: boolean; disabled?: boolean; title?: string; active?: boolean; onHover?: (on: boolean) => void }) {
  return (
    <button class={`btn${props.primary ? ' primary' : ''}${props.active ? ' active' : ''}`} disabled={props.disabled} title={props.title}
      onClick={props.onClick} onMouseEnter={() => props.onHover?.(true)} onMouseLeave={() => props.onHover?.(false)}>
      {props.children}
    </button>
  )
}

/**
 * A number field: type a value, `++8` / `--8` to add to every selected object, step with − / +,
 * or drag the label to scrub. Mixed values show "—".
 */
export function NumberField(props: { label: string; value: number | null; onChange: (v: PatchValue) => void; step?: number; min?: number; max?: number; width?: number }) {
  const step = props.step ?? 8
  const [text, setText] = useState('')
  const [editing, setEditing] = useState(false)
  const shown = editing ? text : props.value === null ? '—' : String(props.value)
  const scrub = useRef<{ x: number; acc: number } | null>(null)

  const commit = (raw: string) => {
    const s = raw.trim()
    setEditing(false)
    if (!s || s === '—') return
    const rel = /^(\+\+|--)\s*(-?\d+)$/.exec(s)
    if (rel) { props.onChange({ add: (rel[1] === '++' ? 1 : -1) * Number(rel[2]) }); return }
    const n = Number(s)
    if (Number.isFinite(n)) props.onChange(clamp(Math.round(n), props.min, props.max))
  }

  return (
    <div class="field">
      <span class="label scrub" title="Drag to change"
        onPointerDown={(e) => { (e.target as HTMLElement).setPointerCapture(e.pointerId); scrub.current = { x: e.clientX, acc: 0 } }}
        onPointerMove={(e) => {
          const s = scrub.current
          if (!s) return
          s.acc += e.clientX - s.x; s.x = e.clientX
          const steps = Math.trunc(s.acc / 6)
          if (steps) { s.acc -= steps * 6; props.onChange({ add: steps * (e.shiftKey ? 1 : step) }) }
        }}
        onPointerUp={() => (scrub.current = null)}>
        {props.label}
      </span>
      <div class="num">
        <button tabIndex={-1} onClick={() => props.onChange({ add: -step })}>−</button>
        <input value={shown} style={props.width ? { width: props.width } : undefined}
          onFocus={(e) => { setText(props.value === null ? '' : String(props.value)); setEditing(true); (e.target as HTMLInputElement).select() }}
          onInput={(e) => setText((e.target as HTMLInputElement).value)}
          onBlur={(e) => commit((e.target as HTMLInputElement).value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') (e.target as HTMLInputElement).blur()
            if (e.key === 'Escape') { setEditing(false); (e.target as HTMLInputElement).blur() }
            e.stopPropagation()
          }} />
        <button tabIndex={-1} onClick={() => props.onChange({ add: step })}>+</button>
      </div>
    </div>
  )
}

function clamp(v: number, min?: number, max?: number) {
  return Math.max(min ?? -Infinity, Math.min(max ?? Infinity, v))
}

/** A texture or flat preview that opens a picker. Mixed values show "—". */
export function Swatch(props: { label: string; kind: PictureKind; name: string | null; onPick: () => void; onClear?: () => void }) {
  const url = props.name ? pictureURL(props.kind, props.name) : null
  return (
    <div class="swatch" onClick={props.onPick} title={`${props.label}: ${props.name ?? 'mixed'} — click to choose`}>
      <div class="thumb">{url ? <img src={url} alt="" /> : <span>{props.name === '-' ? '∅' : props.name === null ? '—' : '?'}</span>}</div>
      <div class="meta">
        <span class="label">{props.label}</span>
        <span class="name">{props.name ?? '—'}</span>
      </div>
      {props.onClear && props.name && props.name !== '-' && (
        <button class="clear" title="Clear" onClick={(e) => { e.stopPropagation(); props.onClear!() }}>×</button>
      )}
    </div>
  )
}

/** A row of flag toggles; `state` is per bit: true, false, or null (mixed). */
export function Flags(props: { flags: { bit: number; name: string; short: string }[]; values: number[]; onToggle: (bit: number, on: boolean) => void }) {
  return (
    <div class="flags">
      {props.flags.map((f) => {
        const on = props.values.map((v) => (v & f.bit) !== 0)
        const all = on.every(Boolean), any = on.some(Boolean)
        return (
          <button key={f.bit} title={f.name} class={`flag${all ? ' on' : any ? ' mixed' : ''}`} onClick={() => props.onToggle(f.bit, !all)}>
            {f.short}
          </button>
        )
      })}
    </div>
  )
}

/** Light-level fader 0–255. */
export function Fader(props: { label: string; value: number | null; onChange: (v: number) => void }) {
  const [v, setV] = useState(props.value ?? 160)
  useEffect(() => { if (props.value !== null) setV(props.value) }, [props.value])
  return (
    <div class="field">
      <span class="label">{props.label}</span>
      <div class="fader">
        <input type="range" min={0} max={255} step={8} value={v}
          onInput={(e) => setV(Number((e.target as HTMLInputElement).value))}
          onChange={(e) => props.onChange(Number((e.target as HTMLInputElement).value))} />
        <span class="mono">{props.value === null ? '—' : v}</span>
      </div>
    </div>
  )
}

/** Thing facing: eight buttons around a dial. */
export function AngleDial(props: { value: number | null; onChange: (deg: number) => void }) {
  const angles = [0, 45, 90, 135, 180, 225, 270, 315]
  return (
    <div class="dial">
      {angles.map((a) => {
        const r = a * Math.PI / 180
        return (
          <button key={a} class={props.value === a ? 'on' : ''} title={`${a}°`} onClick={() => props.onChange(a)}
            style={{ left: `${50 + Math.cos(r) * 38}%`, top: `${50 - Math.sin(r) * 38}%` }} />
        )
      })}
      <span class="mono">{props.value === null ? '—' : `${props.value}°`}</span>
    </div>
  )
}

export function Modal(props: { title: string; onClose: () => void; children: ComponentChildren; wide?: boolean }) {
  return (
    <div class="modal-back" onPointerDown={(e) => { if (e.target === e.currentTarget) props.onClose() }}>
      <div class={`dialog${props.wide ? ' wide' : ''}`} role="dialog" aria-label={props.title}
        onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); props.onClose() } }}>
        <header><span class="label">{props.title}</span><button class="x" onClick={props.onClose}>×</button></header>
        <div class="dialog-body">{props.children}</div>
      </div>
    </div>
  )
}
