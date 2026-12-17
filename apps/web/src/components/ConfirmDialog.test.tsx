import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { ConfirmDialog, DeleteDefinitionConfirm } from './ConfirmDialog.js';

const noop = (): void => undefined;
const del = (method: 'GET' | 'DELETE' | undefined, open = true): string =>
  renderToStaticMarkup(<DeleteDefinitionConfirm open={open} name="Case A" revision={3} method={method} onConfirm={noop} onCancel={noop} />);

describe('ConfirmDialog', () => {
  it('delete text says no API request and mentions DELETE operation', () => {
    const html = del('DELETE');
    expect(html).toContain('Delete test definition?');
    expect(html).toContain("&#x27;Case A&#x27; (rev 3) will be removed from the Studio&#x27;s test repository. This does not send any request to the API and does not delete any API resource. Past run reports keep their snapshot.");
    expect(html).toContain('Its request is an API DELETE; deleting the definition does not execute it.');
    expect(del('GET')).not.toContain('API DELETE');
  });
  it("confirm label is 'Delete test definition'", () => {
    const html = del('GET');
    expect(html).toContain('>Delete test definition</button>');
    expect(html).not.toMatch(/>\s*Delete\s*</);
    expect(html).toContain('tone-danger');
  });
  it('a generic confirm renders title, body and labels', () => {
    const html = renderToStaticMarkup(<ConfirmDialog open title="Discard unsaved changes?" body="x" confirmLabel="Discard" tone="default" onConfirm={noop} onCancel={noop} />);
    expect(html).toContain('Discard unsaved changes?');
    expect(html).toContain('>Discard</button>');
    expect(html).toContain('>Cancel</button>');
  });
});
