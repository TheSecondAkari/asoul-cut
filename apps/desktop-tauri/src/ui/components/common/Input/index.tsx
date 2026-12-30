/**
 * Input —— 单行文本输入标准控件。
 * 透传全部原生 input 属性（type 默认 text），统一高度/边框/focus 柔光/hover/
 * disabled 外观，颜色全部走主题 token。error 时边框与 focus 环转危险色。
 * checkbox/range/color/file 等原生控件不使用本组件。
 */
import { forwardRef, type InputHTMLAttributes } from 'react';
import './index.css';

export interface InputProps extends InputHTMLAttributes<HTMLInputElement> {
  /** 校验失败态：红色边框，focus 环也转危险色。 */
  error?: boolean;
}

export const Input = forwardRef<HTMLInputElement, InputProps>(function Input(
  { className = '', error, type = 'text', 'aria-invalid': ariaInvalid, ...rest },
  ref
) {
  const classes = [
    'ui-input',
    error ? 'is-error' : '',
    className,
  ]
    .filter(Boolean)
    .join(' ');
  return (
    <input
      ref={ref}
      type={type}
      className={classes}
      aria-invalid={ariaInvalid ?? (error ? true : undefined)}
      {...rest}
    />
  );
});
