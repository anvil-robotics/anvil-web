import { clsx, type ClassValue } from 'clsx'
import { twMerge } from 'tailwind-merge'

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs))
}

/** Words from the backend or the SDK as the page says them: a `joint_6`, as a description names it, is J6 here. */
export function shortJoints(text: string): string {
  return text.replace(/\bjoint_(\d+)\b/g, 'J$1')
}

/** A message as the backend writes it, lower-case and run on, as a sentence on its own. */
export function sentence(message: string): string {
  return message.charAt(0).toUpperCase() + message.slice(1)
}
