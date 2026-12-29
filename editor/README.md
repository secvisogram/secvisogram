# `@secvisogram/editor`

`@secvisogram/editor` provides the `<secvisogram-editor>` custom element as a static asset tree.

## Install and host

Install the package, then expose the complete `dist/` directory as static files. Keep its contents and relative paths together; the bundle loads its chunks, workers, locale data, CVSS assets, and field-help Markdown from that tree.

```sh
npm install @secvisogram/editor
```

For example, configure your web server to expose `node_modules/@secvisogram/editor/dist/` at `https://static.example.com/secvisogram-editor/`, then use:

```html
<script
  type="module"
  src="https://static.example.com/secvisogram-editor/secvisogram-editor.js"
></script>
<secvisogram-editor></secvisogram-editor>
```

The same layout works at a nested base path. Serve the page over HTTP(S); `file://` is not supported. The editor script must be the last script with an absolute `http(s)` URL in the document when it evaluates, because Webpack uses that script URL to locate the asset tree.

When the asset tree is hosted on a different origin from the page, configure that host to allow cross-origin requests for the module workers (`editor.worker.js` and `json.worker.js`) and fetched assets such as locales and field-help Markdown. Public CDNs commonly permit these requests; self-hosted storage must provide suitable CORS headers.

## Content-Security-Policy

The editor runs under a strict policy. The values below were measured with Chromium 159 (Playwright 1.65.2). The packaged editor was first loaded under `default-src 'none'` in report-only mode to collect every violation. The derived policy was then enforced and the run repeated without violations. The run covered:

- editing in the form and in the JSON tab
- the preview tab
- the documentation side bar
- client validation, and remote validation against a `validatorUrl`
- loading a CSAF 2.1 document
- switching `locale`

When the page and the asset tree share an origin:

```
script-src 'self' 'unsafe-eval';
worker-src 'self';
connect-src 'self' https://validator.example.com;
style-src 'unsafe-inline';
img-src data:
```

When the asset tree is hosted on a different origin (`https://static.example.com`):

```
script-src https://static.example.com 'unsafe-eval';
worker-src blob: https://static.example.com;
connect-src https://static.example.com https://validator.example.com;
style-src 'unsafe-inline';
img-src data:
```

Add these sources to the policy of the host page. `https://validator.example.com` stands for the origin of your `validatorUrl` and is only needed if you set one.

| Directive     | Why                                                                                                                                                                                                                                                                                                     |
| ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `script-src`  | The editor script and its lazily loaded chunks. `'unsafe-eval'` is required: the validation library compiles JSON schemas with `new Function`, and without it the editor throws. It also covers the WebAssembly modules used by the CSAF 2.1 checks, so `'wasm-unsafe-eval'` is not needed in addition. |
| `worker-src`  | The Monaco workers `editor.worker.js` and `json.worker.js`. A cross-origin asset tree starts them through a `blob:` URL, so `blob:` is required there in addition to the asset origin.                                                                                                                  |
| `connect-src` | Fetches of the locale files, the field-help Markdown and the `.wasm` files from the asset tree, and the validator service if `validatorUrl` is set.                                                                                                                                                     |
| `style-src`   | The editor injects `<style>` elements and sets `style` attributes. It offers no nonce, so `'unsafe-inline'` is required.                                                                                                                                                                                |
| `img-src`     | Monaco draws its squiggles from `data:` SVGs.                                                                                                                                                                                                                                                           |

No violations occurred for `font-src`, `frame-src`, `media-src`, `object-src` or `manifest-src`, so `'none'` is enough for them.

## Element contract

Set properties as JavaScript properties, not HTML attributes. Wait until the element is defined first. A value assigned earlier shadows the element's property and is ignored by the editor.

```js
await customElements.whenDefined('secvisogram-editor')
const editor = document.querySelector('secvisogram-editor')

editor.locale = 'en'
editor.validatorUrl = 'https://validator.example.com'
editor.autoAssignVulnId = true
editor.doc = { document: { category: 'csaf_base', csaf_version: '2.0' } }

editor.addEventListener('csaf-change', (event) => save(event.detail.doc))
editor.addEventListener('csaf-validate', (event) => {
  const { valid, errors } = event.detail
})
```

| Property           | Type      | Description                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| ------------------ | --------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `doc`              | `object`  | The CSAF document. Reading returns the document the editor currently holds, including unsaved edits. Writing loads a new document and resets the editor. Values that are not objects, such as `undefined`, are ignored.                                                                                                                                                                                                                                                                                                                      |
| `locale`           | `string`  | Language code. Defaults to `en`, the only locale in the package. Any other code is loaded from `locales/<code>/translation.json` in the asset tree, so you have to add that file yourself. If it is missing, the editor falls back to `en`.                                                                                                                                                                                                                                                                                                  |
| `validatorUrl`     | `string`  | Base URL of a validator service. Remote validation is offered, as a `POST` to `<validatorUrl>/api/v1/validate`, only if it is set. The service must allow cross-origin requests from the host page.                                                                                                                                                                                                                                                                                                                                          |
| `autoAssignVulnId` | `boolean` | Assigns a `dl_vuln_id` to each vulnerability that is added in the form editor of a CSAF 2.1 document. Defaults to `false`; only the boolean `true` switches it on, every other value switches it off. The ID has the form `VULN-0001` and is unique in the document; IDs that `document.involvement.actions[*].dl_vuln_ids` refer to count as used. An existing `dl_vuln_id` is never overwritten and the user can still edit the assigned value. CSAF 2.0 documents, documents written to `doc` and edits in the JSON tab are not affected. |

Both events are dispatched on the element and do not bubble.

| Event           | `detail`            | Description                                                                                                                                                                                                                                                                                                                                                                                  |
| --------------- | ------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `csaf-change`   | `{ doc }`           | The user changed the document. `doc` is the document after the change.                                                                                                                                                                                                                                                                                                                       |
| `csaf-validate` | `{ valid, errors }` | The result for the document the editor holds, after it was loaded or edited. `valid` is a boolean. Each entry of `errors` is `{ type, instancePath, message, testId? }` with `type` one of `error`, `warning` or `info`. `testId` is the CSAF test ID, such as `6.1.27.11`, and is only present for errors that come from a numbered test. A remote result is merged in until the next edit. |

The [embedding contract](https://github.com/secvisogram/csaf-cms-frontend/blob/main/docs/embedding-contract.md) of the CSAF CMS is the authoritative source for these properties and events.

## Limitations

- Use one `<secvisogram-editor>` per page. Instances share module-level state such as the language, generated IDs and keyboard handling, so a second editor interferes with the first.
- Writing a CSAF 2.1 document to `doc` makes the editor ask the user to confirm the switch to the beta CSAF 2.1 version. If the user cancels, the previous document stays and no event fires, so the host cannot tell that the write was declined. Read `doc` back to find out what the editor holds.
- Writing `doc` loads a new document without emitting `csaf-change`. Treat what you wrote as the baseline and listen to `csaf-change` only for edits made after that.

## Embedded behavior

The host owns the document lifecycle, so the embedded editor restricts the features that would conflict with it:

- The tracking fields (`document.tracking.id`, the revision-history `date`, `legacy_version`, `number` and `summary`, and the generator engine `name` and `version`) are read-only. The host CMS owns their values.
- Revision-history entries can be neither added nor deleted.
- The export dialog does not show the "unsaved file" notice.
- **New** is not offered, neither as a button nor through a hotkey. Load content through `doc` instead. If `doc` is omitted, the editor starts on its empty initial document. Opening files or URLs inside the editor is not available. The JSON tab and the form can still be used for editing.
- `mousemove` events over the JSON editor's text area do not bubble up to the host page, because the editor needs them to hide its hover. Listeners registered in the capture phase still see them.

### Keyboard shortcuts

The editor's shortcuts only act while keyboard focus is inside the editor. Key presses elsewhere on the page are left to the browser and the host. The key bindings are fixed defaults. The embedded editor never loads an app configuration, so the host cannot change them.

### Unsaved changes

The editor does not register a `beforeunload` handler. The host owns the unsaved-changes prompt. Track edits through `csaf-change` or by reading `doc`.
