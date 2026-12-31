import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { Gesture } from 'react-native-gesture-handler';
import type { CropDecision, ScanPhoto } from '@/lib/document-scan';
import { TenantThemeTestProvider } from '@/lib/tenant/TenantThemeContext';
import { defaultResolvedTheme } from '@/lib/tenant/theme/defaults';
import { ScanCropModal } from './scan-crop-modal';
import type { CropSession } from './use-document-extraction';

type PanCallbacks = {
  start?: () => void;
  update?: (event: { translationX: number; translationY: number }) => void;
};

// The gesture preset has no runOnJS. This chain also records the callbacks.
function recordingPan() {
  const callbacks: PanCallbacks = {};
  const gesture = {
    callbacks,
    runOnJS: () => gesture,
    onStart: (start: PanCallbacks['start']) => {
      callbacks.start = start;
      return gesture;
    },
    onUpdate: (update: PanCallbacks['update']) => {
      callbacks.update = update;
      return gesture;
    },
  };
  return gesture;
}

const photo: ScanPhoto = { uri: 'file:///cache/a.jpg', width: 3000, height: 4000 };
// The stage has a 24 point margin, so the photo is shown at 300 x 400 points.
const stage = { width: 348, height: 448 };

const firstPage: CropSession = { photo, pageNumber: 1, canAddPage: true, pendingAction: null };
const secondPage: CropSession = { ...firstPage, pageNumber: 2 };

function renderCrop(session: CropSession | null = firstPage) {
  const onDecide = vi.fn<(decision: CropDecision) => void>();
  const view = render(<ScanCropModal session={session} onDecide={onDecide} />, {
    wrapper: ({ children }) => (
      <TenantThemeTestProvider theme={defaultResolvedTheme}>{children}</TenantThemeTestProvider>
    ),
  });
  return { ...view, onDecide };
}

function layoutStage() {
  fireEvent(screen.getByTestId('scan-crop-stage'), 'layout', {
    nativeEvent: { layout: { x: 0, y: 0, ...stage } },
  });
}

function drag(handle: string, translationX: number, translationY: number) {
  let node = screen.getByTestId(`scan-crop-${handle}`, { includeHiddenElements: true });
  while (!node.props.gesture) {
    node = node.parent!;
  }
  const { callbacks } = node.props.gesture as ReturnType<typeof recordingPan>;
  act(() => callbacks.start!());
  act(() => callbacks.update!({ translationX, translationY }));
}

const press = (label: string) => fireEvent.press(screen.getByLabelText(label));

const nativeBack = () => act(() => screen.UNSAFE_getByProps({ animationType: 'none' }).props.onRequestClose());

beforeEach(() => {
  vi.mocked(Gesture.Pan).mockImplementation(recordingPan as never);
});

describe('ScanCropModal', () => {
  it('given no session, then it renders nothing', () => {
    renderCrop(null);

    expect(screen.queryByText('Use photo')).toBeNull();
  });

  it('given a photo, then the image is on the photo rectangle without margins', () => {
    renderCrop();
    layoutStage();

    expect(screen.getByTestId('scan-crop-image')).toHaveStyle({
      left: 24,
      top: 24,
      width: 300,
      height: 400,
    });
  });

  it('given a photo, then the image does not keep a cached copy', () => {
    renderCrop();
    layoutStage();

    expect(screen.getByTestId('scan-crop-image').props.cachePolicy).toBe('none');
  });

  it('given the first rectangle, when the user confirms, then there is no region', () => {
    const { onDecide } = renderCrop();
    layoutStage();

    press('Use photo');

    expect(onDecide).toHaveBeenCalledWith({ action: 'use', region: null });
  });

  it('given two corner drags and a move, when the user confirms, then the region is in pixels', () => {
    const { onDecide } = renderCrop();
    layoutStage();

    drag('topLeft', 30, 40);
    drag('bottomRight', -90, -120);
    drag('move', 30, 40);
    press('Use photo');

    expect(onDecide).toHaveBeenCalledWith({
      action: 'use',
      region: { originX: 600, originY: 800, width: 1800, height: 2400 },
    });
  });

  it('given a smaller rectangle, when the user presses Full photo, then there is no region', () => {
    const { onDecide } = renderCrop();
    layoutStage();
    drag('topRight', -60, 60);
    drag('bottomLeft', 60, -60);

    press('Full photo');
    press('Use photo');

    expect(onDecide).toHaveBeenCalledWith({ action: 'use', region: null });
  });

  it('given the crop screen, then the handles are hidden from screen readers', () => {
    renderCrop();
    layoutStage();

    expect(screen.queryByTestId('scan-crop-topLeft')).toBeNull();
    expect(
      screen.getByText('Drag the corners to crop. Press Full photo to undo the crop.')
    ).toBeTruthy();
  });

  it.each([
    ['Retake', 'retake'],
    ['Cancel', 'cancel'],
  ])('given the crop screen, when the user presses %s, then it decides %s', (label, action) => {
    const { onDecide } = renderCrop();

    press(label);

    expect(onDecide).toHaveBeenCalledWith({ action });
  });

  it('given the crop screen, when the user uses native back, then it cancels', () => {
    const { onDecide } = renderCrop();

    nativeBack();

    expect(onDecide).toHaveBeenCalledWith({ action: 'cancel' });
  });

  it('given a waiting session, then the buttons are disabled and native back does nothing', () => {
    const { onDecide } = renderCrop({ ...firstPage, pendingAction: 'use' });

    nativeBack();

    ['Use photo', 'Add page', 'Full photo', 'Retake', 'Cancel'].forEach((label) => {
      expect(screen.getByLabelText(label).props.accessibilityState.disabled).toBe(true);
    });

    expect(onDecide).not.toHaveBeenCalled();
  });

  it.each([
    ['a new photo', 'file:///cache/b.jpg', null],
    ['the same photo', photo.uri, { originX: 300, originY: 400, width: 2700, height: 3600 }],
  ])('given %s after a retake, then the rectangle is correct', (_name, uri, region) => {
    const { onDecide, rerender } = renderCrop();
    layoutStage();
    drag('topLeft', 30, 40);

    rerender(<ScanCropModal session={{ ...firstPage, pendingAction: 'use' }} onDecide={onDecide} />);
    const nextPhoto = { ...photo, uri };
    rerender(<ScanCropModal session={{ ...firstPage, photo: nextPhoto }} onDecide={onDecide} />);
    if (uri !== photo.uri) layoutStage();
    press('Use photo');

    expect(onDecide).toHaveBeenCalledWith({ action: 'use', region });
  });
});

describe('ScanCropModal pages', () => {
  const help = 'Drag the corners to crop. Press Full photo to undo the crop.';

  it('given page 1, then it shows the page number and the single page labels', () => {
    renderCrop();

    expect(screen.getByText('Page 1')).toBeTruthy();
    expect(screen.getByLabelText('Use photo')).toBeTruthy();
    expect(screen.getByLabelText('Cancel')).toBeTruthy();
    expect(screen.getByText(help)).toBeTruthy();
  });

  it('given a later page, then it shows Finish and Cancel scan', () => {
    const { onDecide } = renderCrop(secondPage);
    layoutStage();

    expect(screen.getByText('Page 2')).toBeTruthy();
    expect(screen.getByText(help)).toBeTruthy();
    expect(screen.queryByLabelText('Use photo')).toBeNull();
    press('Finish');
    expect(onDecide).toHaveBeenLastCalledWith({ action: 'use', region: null });
    press('Cancel scan');
    expect(onDecide).toHaveBeenLastCalledWith({ action: 'cancel' });
  });

  it('given the last page, then it does not offer Add page', () => {
    renderCrop({ ...secondPage, canAddPage: false });

    expect(screen.queryByLabelText('Add page')).toBeNull();
  });

  it('given a smaller rectangle, when the user presses Add page, then it sends the region', () => {
    const { onDecide } = renderCrop();
    layoutStage();
    drag('topLeft', 30, 40);

    press('Add page');

    expect(onDecide).toHaveBeenCalledWith({
      action: 'addPage',
      region: { originX: 300, originY: 400, width: 2700, height: 3600 },
    });
  });
});

describe('ScanCropModal camera failure and progress', () => {
  const failureText = 'The camera did not open. Try again.';

  it('given a failed camera, then it shows a message', () => {
    renderCrop({ ...firstPage, cameraFailed: true });

    expect(screen.getByText(failureText)).toBeTruthy();
  });

  it('given no camera failure, then it shows no message', () => {
    renderCrop();

    expect(screen.queryByText(failureText)).toBeNull();
  });

  it.each([
    ['use', true],
    ['addPage', false],
    ['retake', false],
  ] as const)('given a pending %s, then the finish button spins: %s', (pendingAction, spins) => {
    renderCrop({ ...firstPage, pendingAction });

    expect(screen.getByLabelText('Use photo').props.accessibilityState).toMatchObject({
      disabled: true,
      busy: spins,
    });
  });
});
