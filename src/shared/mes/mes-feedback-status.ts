// Mes fork layer: the status a signed-out feedback submission answers with. The APIMes endpoint
// answers it for a missing device key; main answers it before sending when the app is signed out,
// after copying the feedback and opening the web ticket page (src/main/mes/feedback/mes-feedback.ts).
export const MES_FEEDBACK_SIGN_IN_REQUIRED_STATUS = 401
