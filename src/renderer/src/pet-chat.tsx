import { createRoot } from 'react-dom/client'
import './assets/main.css'
import './components/native-chat/appearance/native-chat-appearance.css'
import './components/native-chat/markdown/native-chat-markdown.css'
import { PetChat } from './components/pet/PetChat'
import { createChatSelection, type PetChatBridge, type ChatData } from '../../shared/pets/pet-chat'

declare const petChat: PetChatBridge
const bridge = petChat
const root = createRoot(document.getElementById('chat')!)
document.documentElement.style.background = 'transparent'
window.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && !e.isComposing) {
    bridge.action('close')
  }
})
window.addEventListener('drop', (e) => e.preventDefault())
const selection = createChatSelection()
let openingId = 0
let latest: ChatData
function choose(key: string): void {
  selection.choose(key)
  render(latest)
}
function render(data: ChatData): void {
  const selected = selection.update(data.rows)
  root.render(
    <PetChat data={data} bridge={bridge} openingId={openingId} choose={choose} {...selected} />
  )
}
bridge.listen((data, opening) => {
  document.documentElement.classList.toggle('dark', data.dark)
  if (opening) {
    openingId++
    selection.open(data.memory)
  }
  latest = data
  render(data)
})
