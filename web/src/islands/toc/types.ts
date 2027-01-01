// Shared TOC types: heading records and the props of the TOC component.

export type HeadingLevel = 1 | 2 | 3 | 4 | 5 | 6;

export interface Heading {
  id: string;
  text: string;
  level: HeadingLevel;
}

export interface TocProps {
  headings: Heading[];
  inlineNav: HTMLElement | null;
  rail: HTMLElement;
}

export interface Tip {
  text: string;
  top: number;
}
