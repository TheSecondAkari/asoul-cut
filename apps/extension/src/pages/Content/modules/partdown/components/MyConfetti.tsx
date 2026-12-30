import { Button } from '@arco-design/web-react';
import ArcoConfetti from '@arco-materials/confetti-button';
import { IconThumbUp } from '@arco-design/web-react/icon';
import { forwardRef, useImperativeHandle } from 'react';

export const MyConfetti = forwardRef((props, ref) => {
  useImperativeHandle(ref, () => ({
    click: () => {
      document.getElementById('Confetti-Button')?.click?.();
    },
  }));

  return (
    <ArcoConfetti particleCount={120} startVelocity={45} angle={77}>
      <Button
        id="Confetti-Button"
        style={{
          position: 'absolute',
          top: 13,
          left: 13,
          pointerEvents: 'none',
          zIndex: -5,
          opacity: 0,
        }}
        size="mini"
        shape="circle"
        icon={<IconThumbUp style={{ fontSize: 14, verticalAlign: -4 }} />}
      />
    </ArcoConfetti>
  );
});
