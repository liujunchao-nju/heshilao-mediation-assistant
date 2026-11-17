import * as Primitive from '@radix-ui/react-dialog';
import type { ComponentProps } from 'react';
import { X } from 'lucide-react';
import { cn } from '../../lib/utils';

export const Dialog = Primitive.Root;
export const DialogTrigger = Primitive.Trigger;
export const DialogClose = Primitive.Close;
export const DialogTitle = Primitive.Title;
export const DialogDescription = Primitive.Description;
export function DialogHeader({ className, ...props }: ComponentProps<'div'>) {
  return <div className={cn('dialog-header', className)} {...props} />;
}
export function DialogContent({ children, className, ...props }: ComponentProps<typeof Primitive.Content>) {
  return <Primitive.Portal><Primitive.Overlay className="dialog-overlay" />
    <Primitive.Content className={cn('dialog-content', className)} {...props}>
      {children}
      <Primitive.Close className="dialog-x" aria-label="关闭"><X size={20} aria-hidden="true" /></Primitive.Close>
    </Primitive.Content>
  </Primitive.Portal>;
}
