export type CloseChoice = {
  cancel: () => void
  confirm: (tray: boolean) => Promise<void>
}

export function createCloseChoiceController(actions: {
  present: (choice: CloseChoice | null) => void
  save: (tray: boolean) => Promise<void>
  cancel: () => void
  retry: () => void
  proceed: (request: { isQuitting: boolean }) => void
}): (request: { isQuitting: boolean; askCloseBehavior?: boolean }) => void {
  let pending: CloseChoice | null = null
  const dismiss = (): void => {
    pending = null
    actions.present(null)
  }
  return ({ isQuitting, askCloseBehavior }) => {
    if (isQuitting || !askCloseBehavior) {
      if (pending) {
        dismiss()
      }
      actions.proceed({ isQuitting })
      return
    }
    if (pending) {
      return
    }
    const choice: CloseChoice = {
      cancel() {
        if (pending !== choice) {
          return
        }
        dismiss()
        actions.cancel()
      },
      async confirm(tray) {
        await actions.save(tray)
        // An explicit quit may have superseded the prompt during the write.
        if (pending !== choice) {
          return
        }
        dismiss()
        if (tray) {
          actions.cancel()
          actions.retry()
        } else {
          actions.proceed({ isQuitting: false })
        }
      }
    }
    pending = choice
    actions.present(choice)
  }
}
