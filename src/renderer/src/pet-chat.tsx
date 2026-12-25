import { createRoot } from 'react-dom/client'
import './assets/main.css'
import './components/native-chat/appearance/native-chat-appearance.css'
import './components/native-chat/markdown/native-chat-markdown.css'
import { PetChat } from './components/pet/PetChat'
import type { PetChatBridge } from '../../shared/pets/pet-chat'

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
bridge.listen((data) => {
  document.documentElement.classList.toggle('dark', data.dark)
  root.render(<PetChat data={data} bridge={bridge} />)
})
