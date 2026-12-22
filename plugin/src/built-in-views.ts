import type {Component, TFile} from 'obsidian';

/** A registered native handler either renders the request or leaves the fence literal. */
export type NativeView = (container: HTMLElement, file: TFile, view: string, component: Component,
    input?: unknown) => boolean | Promise<boolean>;
