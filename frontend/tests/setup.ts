import '@testing-library/jest-dom/vitest'
import { cleanup } from '@testing-library/react'
import { afterEach, vi } from 'vitest'

HTMLDialogElement.prototype.showModal = function () {
  this.open = true
}
HTMLDialogElement.prototype.close = function () {
  this.open = false
}
window.scrollTo = () => {}
afterEach(() => {
  cleanup()
  window.history.replaceState(null, '', window.location.pathname)
  localStorage.clear()
  vi.unstubAllGlobals()
})
