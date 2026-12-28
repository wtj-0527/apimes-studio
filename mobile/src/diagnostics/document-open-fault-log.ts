import AsyncStorage from '@react-native-async-storage/async-storage'
import * as z from 'zod'
import {
  DOCUMENT_OPEN_FAULTS_KEY,
  documentOpenFaultSchema,
  type DocumentOpenFault
} from './document-open-fault'

const MAX_FAULTS = 6

async function readFaults(): Promise<DocumentOpenFault[]> {
  try {
    const raw = await AsyncStorage.getItem(DOCUMENT_OPEN_FAULTS_KEY)
    return raw ? z.array(documentOpenFaultSchema).max(MAX_FAULTS).parse(JSON.parse(raw)) : []
  } catch {
    return []
  }
}

export async function recordDocumentOpenFault(fault: DocumentOpenFault): Promise<void> {
  const kept = [fault, ...(await readFaults())].slice(0, MAX_FAULTS)
  await AsyncStorage.setItem(DOCUMENT_OPEN_FAULTS_KEY, JSON.stringify(kept)).catch(() => {})
}

/** The failures people were shown, for the copied diagnostics. */
export async function documentOpenFaultLines(): Promise<string[]> {
  return (await readFaults()).map((fault) =>
    [
      fault.at,
      fault.code,
      [fault.step, fault.cause, fault.route].filter(Boolean).join('/'),
      `app ${fault.app ?? 'unreported'}`,
      `desktop ${fault.desktop ?? 'unknown'}`,
      `page ${fault.page ?? 'unknown'}`
    ].join(' · ')
  )
}
