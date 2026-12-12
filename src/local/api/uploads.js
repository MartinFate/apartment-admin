// 本地附件存储：文件落在 App 私有目录，数据库只存文件名与 URL（与远程版结构一致）。
import { Filesystem, Directory } from '@capacitor/filesystem'
import { get, run } from '../db'

const ROOT = 'apartment/tenants'

function extOf(name) {
  const m = /\.([a-zA-Z0-9]{1,5})$/.exec(String(name || ''))
  return m ? `.${m[1].toLowerCase()}` : '.jpg'
}

async function blobToBase64(blob) {
  const bytes = new Uint8Array(await blob.arrayBuffer())
  let binary = ''
  const chunk = 0x8000
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk))
  }
  return btoa(binary)
}

function attachmentsOf(row) {
  try {
    const a = JSON.parse(row?.attachments || '{}')
    return { idCardFront: null, idCardBack: null, contracts: [], ...a }
  } catch {
    return { idCardFront: null, idCardBack: null, contracts: [] }
  }
}

export async function uploadForTenant(tenantId, formData) {
  const id = Number(tenantId)
  const row = await get('SELECT attachments FROM tenants WHERE id=?', [id])
  if (!row) throw new Error('租户不存在，无法保存附件')
  const att = attachmentsOf(row)

  for (const [field, file] of formData.entries()) {
    if (!file || typeof file.arrayBuffer !== 'function') continue
    const isContract = field === 'contracts'
    const prefix = isContract ? 'contract' : field
    const filename = `${prefix}_${Date.now()}${extOf(file.name)}`
    await Filesystem.writeFile({
      path: `${ROOT}/${id}/${filename}`,
      data: await blobToBase64(file),
      directory: Directory.Data,
      recursive: true
    })
    const url = `/api/uploads/tenants/${id}/${filename}`
    if (isContract) att.contracts.push({ name: file.name || filename, url })
    else att[field] = { name: file.name || filename, url }
  }

  await run('UPDATE tenants SET attachments=? WHERE id=?', [JSON.stringify(att), id])
  return { attachments: att }
}

export async function deleteForTenant(tenantId, field, index) {
  const id = Number(tenantId)
  const row = await get('SELECT attachments FROM tenants WHERE id=?', [id])
  if (!row) return { attachments: {} }
  const att = attachmentsOf(row)
  let url = ''
  if (field === 'idCardFront' || field === 'idCardBack') {
    url = att[field]?.url || ''
    att[field] = null
  } else if (field === 'contract') {
    const i = Number(index)
    if (Number.isInteger(i) && att.contracts[i]) {
      url = att.contracts[i].url
      att.contracts.splice(i, 1)
    }
  }
  if (url) {
    try {
      await Filesystem.deleteFile({ path: url.replace('/api/uploads/', ''), directory: Directory.Data })
    } catch {
      /* 文件已不存在时忽略，仍更新元数据 */
    }
  }
  await run('UPDATE tenants SET attachments=? WHERE id=?', [JSON.stringify(att), id])
  return { attachments: att }
}
