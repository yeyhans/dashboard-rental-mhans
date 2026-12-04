# Admin approval of clients + reliable contract generation

Branch `feat/admin-approve-client` (base main fd86372; WIP worker-auth/email commit 4c58f8f on top).
Engram mirror `odd/admin-approve-client/tasks`. Dashboard only; no DB migration, no frontend change.

## Specs

- S1. User request (verbatim): "recientemente hize un cambio por que no podia subir documentacion de los usuarios como administrador, necesito que asegures que el flujo sea correcto e incluye un boton para que el administrador pueda aprobar a los usuarios. Por ejemplo se valido "Francisco irribarra" el ultimo registrado pero no pudo realizar solicitudes el cliente por que su cuenta aun aparece en revision. Creo que el unico que faltaba era la firma."
- S2. Decision (user): "Aprobar = generar contrato + aceptar términos". No new DB column and no frontend change. The client portal (`frontend/src/lib/portal.ts` `isContractComplete`, `OrderConfirmationForm.tsx`) unblocks requests only when `user_profiles.url_user_contrato` is set AND `terminos_aceptados === true`; the firma alone unblocks nothing. The dashboard status `validado` (`src/lib/clientStatus.ts`) additionally needs cédula anverso + reverso (+ e-RUT for empresa).
- S3. "Aprobar" button in the dashboard users UI (row actions and/or user details), shown for clients that are not `validado`, with a confirmation step. Approving runs server-side behind `withAuth` (admin/super_admin; operators forbidden, unauthenticated 401):
  - First verifies required documents: `url_rut_anverso`, `url_rut_reverso`, `url_firma`, and the e-RUT (`new_url_e_rut_empresa`/`url_empresa_erut`) when the client is a company. If anything is missing it answers 400 with a Spanish, user-friendly message listing what is missing, and leaves the profile unchanged.
  - Then generates the contract PDF, uploads it, and saves `url_user_contrato` and `terminos_aceptados = true`. Success only after both are persisted.
  - If generation or upload fails it answers an error, saves nothing, and the UI shows the error toast. After success the UI refreshes so the client shows `validado`.
- S4. "Regenerar contrato" (`POST /api/contracts/generate-pdf`) must not report success when the PDF upload to the worker fails (today it logs "Continuing without…" and leaves `url_user_contrato` empty: the silent failure that kept clients blocked). It must return an error and not write `terminos_aceptados`/contract fields in that case.
- S5. Document upload flow (S1 "asegures que el flujo sea correcto"): admin upload of rut_anverso, rut_reverso, e_rut_empresa and firma through `/api/users/documents` stays working; after an upload in Edit/Create dialogs the client status/checklist reflects the new document, and the UI tells the admin when the client is ready to approve.

## Tasks

- T1 — S4 — extract contract generate+upload into a service that throws on upload failure; endpoint returns error — commit: a813254 (done; service API `generateUserContract(userId, userData, {uploadToR2})`, `UserContractError`)
- T2 — S2, S3, S5 — approve endpoint + ClientApprovalService + "Aprobar" button + status refresh — commit: 74388e7, fixes 3c664a4 (done)
- T3 — S1-S5 — independent verify (Risk item 2: new admin-guarded write endpoint) — done: S1-S5 met on 3c664a4 (focused 172 passed; full suite only pre-existing failures; tsc unavailable)

## Log

- L1. User (verbatim): "recientemente hize un cambio por que no podia subir documentacion de los usuarios como administrador, necesito que asegures que el flujo sea correcto e incluye un boton para que el administrador pueda aprobar a los usuarios. Por ejemplo se valido "Francisco irribarra" el ultimo registrado pero no pudo realizar solicitudes el cliente por que su cuenta aun aparece en revision. Creo que el unico que faltaba era la firma. ODD"
- L2. Exploration: no approval column exists; frontend gate = contract + terms (client-side only, `frontend/src/pages/api/orders.ts` does not check). Admin firma upload only writes `url_firma`; the contract is generated only by "Regenerar contrato", which swallows worker upload failures. Uncommitted WIP added worker auth headers (`createWorkerAuthHeaders`) to contract/budget uploads — likely root cause of failed contract uploads.
- L3. User decisions: button = generate contract + accept terms (no DB/frontend change); user will approve Francisco with the new button after deploy; commit the WIP first as its own commit (4c58f8f).
- L4. Verify round 1 (static): approval replayed full profile snapshot, zero-row update returned success, no firma upload in DocumentUploadSection, non-decimal IDs accepted, Regenerar render/invalid-PDF errors changed 500->502. Fixed in 3c664a4 (contract-only persist, `.select` row check, firma PNG/JPEG upload client+server with magic bytes, strict ID, 500 restored).
- L5. Verify round 2: S1-S5 met. Live worker/Supabase and the production account (Francisco) not exercised; user will approve him with the new button after deploy. TypeScript not installed locally.
- L6. Native review review-19ed3f580f7e6eab (base 4c58f8f): correction R3-002/R4-003 (blank new e-RUT masked legacy URL) fixed in 2a0134e; approved and acknowledged. Advisory follow-ups: stale post-approval refresh with concurrent edits, approval retry idempotency, worker upload timeout in modal, signature decodability, PDF/WebP firma conversion, customer name in this doc.
