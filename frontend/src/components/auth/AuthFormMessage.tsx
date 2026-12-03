/** Reserve a compact message row to avoid moving the primary action on ordinary validation errors. */
export default function AuthFormMessage({ message }: { readonly message?: string }) {
  return <div className="auth-feedback" role={message ? 'alert' : undefined} aria-live="polite" aria-atomic="true">
    {message || '\u00a0'}
  </div>;
}
