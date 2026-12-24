import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import Slip from '@/components/Slip';
import type { OpenedItem } from '@/hooks/useOpened';

const membership = { sessionId: 's1', token: 't', memberId: 'me', encrypted: false, expiresAt: 0, personal: false };
const base: OpenedItem = { id: '1', type: 'text', content: 'the quick brown fox', pinned: false, createdAt: Date.now(), senderId: 'other', deviceLabel: 'Mac' };

function show(item: Partial<OpenedItem> = {}, props = {}) {
  const calls = { onPin: jest.fn(), onDelete: jest.fn(), onEdit: jest.fn().mockResolvedValue({ ok: true }), onReveal: jest.fn().mockResolvedValue(null), onSave: jest.fn(), notify: jest.fn() };
  render(<ul><Slip item={{ ...base, ...item }} membership={membership} encryptionKey={null} isMine={false} paper="pink" mayChange={false} canSave={false} {...calls} {...props} /></ul>);
  return calls;
}

describe('Slip', () => {
  it('shows the item, its note and its sender', () => {
    show({ description: 'Animal facts' });
    expect(screen.getByText('the quick brown fox')).toBeInTheDocument();
    expect(screen.getByText('Animal facts')).toBeInTheDocument();
    expect(screen.getByText('Mac')).toBeInTheDocument();
  });

  it('offers editing and deleting only to those who may', () => {
    show();
    expect(screen.queryByText('Edit')).toBeNull();
    expect(screen.queryByText('Delete')).toBeNull();
  });

  it('saves an edit', async () => {
    const { onEdit } = show({}, { mayChange: true });
    fireEvent.click(screen.getByText('Edit'));
    fireEvent.change(screen.getByLabelText('Edit text'), { target: { value: 'https://fox.dev' } });
    fireEvent.click(screen.getByText('Save changes'));
    expect(onEdit).toHaveBeenCalledWith('url', 'https://fox.dev');
    await waitFor(() => expect(screen.queryByLabelText('Edit text')).toBeNull());
  });

  it('pins', () => {
    const { onPin } = show();
    fireEvent.click(screen.getByLabelText('Pin'));
    expect(onPin).toHaveBeenCalledWith(true);
  });

  it('hides a one-time item until it is opened', () => {
    const { onReveal } = show({ burn: true, content: '' });
    expect(screen.queryByText('Copy')).toBeNull();
    fireEvent.click(screen.getByText('Open it now'));
    expect(onReveal).toHaveBeenCalled();
  });

  it('never makes a script out of a link', () => {
    show({ type: 'url', content: 'javascript:alert(1)' });
    expect(screen.getByRole('link')).toHaveAttribute('href', 'https://javascript:alert(1)');
  });
});
