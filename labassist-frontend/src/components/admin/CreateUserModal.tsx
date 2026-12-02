import { useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { isAxiosError } from 'axios'
import { adminApi } from '../../services/api'
import { Modal } from '../ui/Modal'
import { Input } from '../ui/Input'
import { Select } from '../ui/Select'
import { Button } from '../ui/Button'
import type { CreateUserPayload, User, UserRole } from '../../types'

const ROLE_OPTIONS: { value: UserRole; label: string }[] = [
  { value: 'instructor', label: 'อาจารย์' },
  { value: 'staff', label: 'เจ้าหน้าที่' },
  { value: 'student', label: 'นักศึกษา' },
]

const PREFIX_OPTIONS = [
  { value: '', label: 'เลือกคำนำหน้า' },
  { value: 'นาย', label: 'นาย' },
  { value: 'นางสาว', label: 'นางสาว' },
]

const EMPTY = {
  role: 'instructor' as UserRole,
  full_name: '',
  full_name_en: '',
  name_prefix: '',
  student_id: '',
  national_id: '',
  phone: '',
  birth_date: '',
  email: '',
}

/** "1234567890121" → "1-2345-67890-12-1" while typing. */
function formatNationalID(text: string): string {
  const d = text.replace(/\D/g, '').slice(0, 13)
  const parts = [d.slice(0, 1), d.slice(1, 5), d.slice(5, 10), d.slice(10, 12), d.slice(12, 13)]
  return parts.filter(Boolean).join('-')
}

/** Thai national ID check digit (mod 11). */
function validNationalID(text: string): boolean {
  const d = text.replace(/\D/g, '')
  if (d.length !== 13) return false
  let sum = 0
  for (let i = 0; i < 12; i++) sum += Number(d[i]) * (13 - i)
  return (11 - (sum % 11)) % 10 === Number(d[12])
}

interface Props {
  isOpen: boolean
  onClose: () => void
  onCreated?: (user: User) => void
}

/**
 * Admin "add user" dialog. Instructors, staff and admins need only a name
 * and role; a student also needs ID, national ID, phone and birth date, and
 * an English name or university email so their first Google sign-in links
 * to this account.
 */
export function CreateUserModal({ isOpen, onClose, onCreated }: Props) {
  const [form, setForm] = useState(EMPTY)
  const qc = useQueryClient()
  const isStudent = form.role === 'student'

  const mut = useMutation({
    mutationFn: adminApi.createUser,
    onSuccess: (user) => {
      qc.invalidateQueries({ queryKey: ['admin-users'] })
      qc.invalidateQueries({ queryKey: ['admin-stats'] })
      setForm(EMPTY)
      onCreated?.(user)
      onClose()
    },
  })
  const serverError = mut.error
    ? (isAxiosError(mut.error) && mut.error.response?.data?.error) || 'สร้างบัญชีไม่สำเร็จ กรุณาลองใหม่'
    : ''

  const nidError = isStudent && form.national_id.replace(/\D/g, '').length === 13 && !validNationalID(form.national_id)
    ? 'เลขประจำตัวประชาชนไม่ถูกต้อง (เลขตรวจสอบไม่ตรง)'
    : undefined
  const linkMissing = isStudent && !form.full_name_en.trim() && !form.email.trim()

  function set(k: keyof typeof EMPTY) {
    return (e: { target: { value: string } }) => {
      mut.reset()
      setForm((f) => ({ ...f, [k]: k === 'national_id' ? formatNationalID(e.target.value) : e.target.value }))
    }
  }

  function close() {
    mut.reset()
    onClose()
  }

  function submit(e: React.FormEvent) {
    e.preventDefault()
    if (nidError || linkMissing) return
    const payload: CreateUserPayload = { full_name: form.full_name, full_name_en: form.full_name_en, role: form.role }
    if (isStudent) {
      Object.assign(payload, {
        name_prefix: form.name_prefix,
        student_id: form.student_id,
        national_id: form.national_id,
        phone: form.phone,
        birth_date: form.birth_date,
        email: form.email,
      })
    }
    mut.mutate(payload)
  }

  const today = new Date().toISOString().slice(0, 10)

  return (
    <Modal isOpen={isOpen} onClose={close} title="เพิ่มผู้ใช้ใหม่" size="md">
      <form onSubmit={submit} style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
        <Select label="บทบาท *" value={form.role} onChange={set('role')} options={ROLE_OPTIONS} />

        {isStudent ? (
          <>
            <div style={{ display: 'grid', gridTemplateColumns: '140px 1fr', gap: 12 }}>
              <Select label="คำนำหน้า *" value={form.name_prefix} onChange={set('name_prefix')} options={PREFIX_OPTIONS} required />
              <Input label="ชื่อ-นามสกุล *" value={form.full_name} onChange={set('full_name')} required />
            </div>
            <Input
              label="ชื่อ-นามสกุล (ภาษาอังกฤษ)" value={form.full_name_en} onChange={set('full_name_en')}
              placeholder="เช่น Somchai Jaidee" hint="ต้องตรงกับชื่อในบัญชี Google ของมหาวิทยาลัย"
            />
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
              <Input
                label="รหัสนักศึกษา *" value={form.student_id} onChange={set('student_id')}
                inputMode="numeric" maxLength={10} pattern="\d{8,10}" title="ตัวเลข 8-10 หลัก" required
              />
              <Input
                label="เบอร์โทรศัพท์ *" value={form.phone} onChange={set('phone')}
                inputMode="tel" placeholder="0812345678" required
              />
            </div>
            <Input
              label="เลขประจำตัวประชาชน *" value={form.national_id} onChange={set('national_id')}
              inputMode="numeric" placeholder="x-xxxx-xxxxx-xx-x" autoComplete="off" required
              error={nidError} hint="เก็บแบบเข้ารหัส · ในรายชื่อแสดงแค่ 3 หลักท้าย แอดมินกดดูเลขเต็มได้"
            />
            <Input
              label="วัน/เดือน/ปีเกิด *" type="date" value={form.birth_date} onChange={set('birth_date')}
              max={today} required
            />
            <Input
              label="อีเมลมหาวิทยาลัย" type="email" value={form.email} onChange={set('email')}
              placeholder="lastname_f@silpakorn.edu"
              hint="ถ้ากรอก ระบบจะผูกบัญชีกับนักศึกษาได้แน่นอนตอนเข้าสู่ระบบด้วย Google"
            />
            {linkMissing && (
              <p style={{ fontSize: 12, color: 'var(--amber)' }}>
                กรอกชื่อภาษาอังกฤษหรืออีเมลมหาวิทยาลัยอย่างน้อยหนึ่งช่อง เพื่อให้ระบบผูกบัญชีตอนนักศึกษาเข้าสู่ระบบ
              </p>
            )}
          </>
        ) : (
          <>
            <p style={{ fontSize: 13, color: 'var(--ink-500)' }}>
              กรอกแค่ชื่อ-นามสกุลและบทบาท — อีเมลจะถูกเติมเองภายหลังตอนเจ้าของบัญชีเข้าสู่ระบบ
            </p>
            <Input label="ชื่อ-นามสกุล *" value={form.full_name} onChange={set('full_name')} required />
            <Input label="ชื่อ-นามสกุล (ภาษาอังกฤษ)" value={form.full_name_en} onChange={set('full_name_en')} placeholder="เช่น Somchai Jaidee" />
          </>
        )}

        {serverError && (
          <div role="alert" style={{ fontSize: 13, color: 'var(--red)', background: 'var(--red-bg)', borderRadius: 'var(--radius-input)', padding: '10px 12px' }}>
            {serverError}
          </div>
        )}
        <div style={{ display: 'flex', gap: 10, justifyContent: 'flex-end' }}>
          <Button type="button" variant="ghost" onClick={close}>ยกเลิก</Button>
          <Button type="submit" loading={mut.isPending} disabled={!!nidError || linkMissing}>สร้างบัญชี</Button>
        </div>
      </form>
    </Modal>
  )
}
