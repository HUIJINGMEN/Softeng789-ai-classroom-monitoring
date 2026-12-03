# Authentication-only Untitled UI Free adapters

Derived from the MIT-licensed public repository https://github.com/untitleduico/react,
pinned to commit `bff7606f3ce705f0ba5984f383f11f865024e1f7`:

- `components/base/input/input.tsx`, `label.tsx`, `hint-text.tsx`
- `components/base/buttons/button.tsx`
- `components/base/checkbox/checkbox.tsx`

The source's React Aria TextField / Group / Input composition, label and hint slots,
pending button composition and CheckboxBase render-state pattern are retained.
Unused sizes, tooltips, icons, shortcuts, anchor variants and destructive variants
are omitted. Tailwind classes are translated to authentication-scoped plain CSS;
the brand palette is monochrome. React 19 ref props are adapted to React 18.
No PRO components or global Tailwind reset are included. See LICENSE.

Only Login and Sign Up consume these components. Do not replace the app-wide
PasswordField or change global form styles to style these controls.
Validation remains in the existing application models; React Aria uses `aria`
validation behavior so it cannot introduce an additional native submission gate.

## Style ownership

`../authControls.css` owns shared Untitled UI dimensions, colours and interaction
states. `../loginLayout.css` and `../studentRegistration.css` own page layout and
spacing only; do not restyle shared input internals there. Legacy password inputs
and account-access buttons remain in `styles/auth.css`; legacy submit-state rules
explicitly exclude `.uui-button` so they cannot override these components.
