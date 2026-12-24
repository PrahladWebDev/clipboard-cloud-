import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import Composer from '@/components/Composer';

const membership = { sessionId: 's1', token: 't', memberId: 'me', encrypted: false, expiresAt: 0, personal: false };
function show(result: { ok: boolean; message?: string } = { ok: true }) {
  const onSend = jest.fn().mockResolvedValue(result);
  const onLargeFile = jest.fn().mockResolvedValue({ ok: true });
  const { container } = render(<Composer membership={membership} encryptionKey={null} onSend={onSend} onLargeFile={onLargeFile} />);
  return { onSend, onLargeFile, box: screen.getByLabelText('Text to send') as HTMLTextAreaElement, picker: container.querySelector('input[type=file]')! };
}

describe('Composer', () => {
  it('sends text and links, then empties', async () => {
    const { onSend, box } = show();
    fireEvent.change(box, { target: { value: ' https://example.com/page ' } });
    fireEvent.click(screen.getByText('Send'));
    expect(onSend).toHaveBeenCalledWith(expect.objectContaining({ type: 'url', content: 'https://example.com/page' }));
    await waitFor(() => expect(box.value).toBe(''));
    fireEvent.change(box, { target: { value: 'some notes' } });
    fireEvent.click(screen.getByText('One-time'));
    fireEvent.click(screen.getByText('Send'));
    expect(onSend).toHaveBeenLastCalledWith(expect.objectContaining({ type: 'text', burn: true }));
    await waitFor(() => expect(box.value).toBe(''));
  });

  it('does not send nothing', () => {
    const { onSend, box } = show();
    fireEvent.change(box, { target: { value: '   ' } });
    expect(screen.getByText('Send')).toBeDisabled();
    expect(onSend).not.toHaveBeenCalled();
  });

  it('keeps the text when sending fails', async () => {
    const { box } = show({ ok: false, message: 'No luck.' });
    fireEvent.change(box, { target: { value: 'hello' } });
    fireEvent.click(screen.getByText('Send'));
    await waitFor(() => expect(screen.getByText('No luck.')).toBeInTheDocument());
    expect(box.value).toBe('hello');
  });

  it('sends files over 50 MB directly', async () => {
    const { onLargeFile, onSend, picker } = show();
    const file = new File(['x'], 'film.mp4');
    Object.defineProperty(file, 'size', { value: 60 * 1024 * 1024 });
    fireEvent.change(picker, { target: { files: [file] } });
    await waitFor(() => expect(onLargeFile).toHaveBeenCalledWith(file));
    expect(onSend).not.toHaveBeenCalled();
  });
});
