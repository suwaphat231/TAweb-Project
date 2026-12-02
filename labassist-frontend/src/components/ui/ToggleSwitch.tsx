interface Props {
  checked: boolean
  onChange: (checked: boolean) => void
  /** Accessible name when no visible label is linked via aria-labelledby. */
  label?: string
  labelledBy?: string
  describedBy?: string
  disabled?: boolean
}

// ToggleSwitch is an on/off switch (role="switch"): a button, so Space and
// Enter flip it and screen readers announce on/off.
export function ToggleSwitch({ checked, onChange, label, labelledBy, describedBy, disabled }: Props) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={labelledBy ? undefined : label}
      aria-labelledby={labelledBy}
      aria-describedby={describedBy}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      style={{
        position: 'relative', flexShrink: 0, width: 44, height: 24, borderRadius: 999, padding: 0,
        border: 'none', cursor: disabled ? 'not-allowed' : 'pointer', opacity: disabled ? 0.5 : 1,
        background: checked ? 'var(--primary)' : 'var(--ink-300, #CBD5E1)',
        transition: 'background .15s',
      }}
    >
      <span
        aria-hidden="true"
        style={{
          position: 'absolute', top: 3, left: checked ? 23 : 3, width: 18, height: 18, borderRadius: '50%',
          background: '#fff', boxShadow: '0 1px 2px rgba(0,0,0,.25)', transition: 'left .15s',
        }}
      />
    </button>
  )
}
