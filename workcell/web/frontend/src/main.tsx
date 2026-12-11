import './index.css'

import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter } from 'react-router'

import { reportError } from './api/errors'
import { App } from './App'
import { PageError } from './components/PageError'

// What the page throws outside drawing, in a handler or a promise no one waits on. An error event with no error is one
// the browser keeps to itself, a script of another origin's, or a notice dressed as one, ResizeObserver's.
window.addEventListener('error', (event) => {
  if (event.error != null) reportError(event.error, 'onerror')
})
window.addEventListener('unhandledrejection', (event) => reportError(event.reason, 'onunhandledrejection'))

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <PageError>
      <BrowserRouter>
        <App />
      </BrowserRouter>
    </PageError>
  </StrictMode>
)
