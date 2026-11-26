/*
 * Copyright (c) "Neo4j"
 * Neo4j Sweden AB [http://neo4j.com]
 *
 * This file is part of Neo4j.
 *
 * Neo4j is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 *
 * This program is distributed in the hope that it will be useful,
 * but WITHOUT ANY WARRANTY; without even the implied warranty of
 * MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
 * GNU General Public License for more details.
 *
 * You should have received a copy of the GNU General Public License
 * along with this program.  If not, see <http://www.gnu.org/licenses/>.
 */
import styled, { css } from 'styled-components'

export const FAVORITES_MOBILE_QUERY = '(max-width: 700px)'

const surface = css`
  --control-height: 36px;
  --control-radius: 8px;
  --pane-padding: 24px;
  --divider: ${p => p.theme.drawerSeparator};
  --field-border: ${p => p.theme.secondaryButtonBorder};
  --muted: color-mix(
    in srgb,
    ${p => p.theme.primaryText} 76%,
    ${p => p.theme.frameBackground}
  );
  --accent: ${p => p.theme.primary};
  --accent-surface: color-mix(in srgb, var(--accent) 15%, transparent);
  --primary-action: color-mix(in srgb, var(--accent) 72%, #151335);
  --danger-action: ${p => p.theme.error};

  box-sizing: border-box;
  inset: 0;
  margin: auto;
  color: ${p => p.theme.primaryText};
  background: ${p => p.theme.frameBackground};
  border: var(--divider);
  border-radius: 16px;
  box-shadow: ${p => p.theme.standardShadow};
  font: 14px / 1.5 ${p => p.theme.primaryFontFamily};

  &::backdrop {
    background: rgba(0, 0, 0, 0.55);
  }

  & :focus-visible {
    outline: 2px solid var(--accent);
    outline-offset: 2px;
  }

  & input:not([type='checkbox']):not([type='file']),
  & select,
  & textarea {
    box-sizing: border-box;
    min-width: 0;
    min-height: var(--control-height);
    color: inherit;
    background: ${p => p.theme.inputBackground};
    border: var(--field-border);
    border-radius: var(--control-radius);
    font: inherit;
    padding: 7px 10px;
    padding-inline-start: var(--field-leading-space, 10px);
  }

  & input::placeholder {
    color: var(--muted);
    opacity: 1;
  }

  @media ${FAVORITES_MOBILE_QUERY} {
    --control-height: 40px;
    --pane-padding: 14px;
  }
`

export const DialogSurface = styled.dialog`
  ${surface}
  width: min(1440px, calc(100vw - 48px));
  height: min(880px, calc(100dvh - 48px));
  max-width: none;
  max-height: none;
  padding: 0;

  &[open] {
    display: flex;
    flex-direction: column;
  }

  @media ${FAVORITES_MOBILE_QUERY} {
    width: calc(100vw - 16px);
    height: calc(100dvh - 16px);
  }
`

export const ConfirmationSurface = styled.dialog`
  ${surface}
  width: min(440px, calc(100vw - 32px));
  padding: var(--pane-padding);

  h2 {
    margin: 0;
    font-size: 20px;
    line-height: 1.3;
  }

  p {
    margin: 12px 0 20px;
    overflow-wrap: anywhere;
  }
`

export const Header = styled.header`
  flex: none;
  border-bottom: var(--divider);

  h1 {
    margin: 0;
    font-size: 22px;
    line-height: 1.25;
  }
`

export const HeaderBar = styled.div`
  display: flex;
  justify-content: space-between;
  align-items: center;
  flex-wrap: wrap;
  gap: 12px 16px;
  padding: 14px var(--pane-padding);

  @media ${FAVORITES_MOBILE_QUERY} {
    padding-block: 10px;
  }
`

export const HeaderTitle = styled.div`
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 0;

  svg {
    flex: none;
    color: var(--muted);
  }
`

export const Actions = styled.div`
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
`

export const ViewSwitcher = styled.nav`
  display: flex;
  gap: 4px;
  padding-inline: var(--pane-padding);
`

export const ViewButton = styled.button.attrs({ type: 'button' })`
  min-height: var(--control-height);
  padding: 6px 12px;
  border: 0;
  border-bottom: 2px solid transparent;
  border-radius: 6px 6px 0 0;
  background: transparent;
  color: var(--muted);
  cursor: pointer;
  font: inherit;
  font-weight: 600;

  &[aria-pressed='true'] {
    color: inherit;
    border-bottom-color: var(--accent);
    background: var(--accent-surface);
  }

  &:hover {
    color: inherit;
    background: var(--accent-surface);
  }
  &:focus-visible {
    outline-offset: -3px;
  }
`

type ButtonVariant =
  | 'primary'
  | 'secondary'
  | 'quiet'
  | 'danger'
  | 'danger-outline'

export const Button = styled.button.attrs<{ type?: 'button' | 'submit' }>(
  props => ({ type: props.type ?? 'button' })
)<{ $variant?: ButtonVariant }>`
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 7px;
  min-height: var(--control-height);
  padding: 6px 11px;
  background: transparent;
  border: var(--field-border);
  border-radius: var(--control-radius);
  color: inherit;
  cursor: pointer;
  font: inherit;
  font-size: 13px;
  font-weight: 600;
  line-height: 1.3;
  white-space: nowrap;

  svg {
    flex: none;
    width: 15px;
    height: 15px;
  }

  &:hover:not(:disabled) {
    background: var(--accent-surface);
  }
  &:disabled {
    cursor: default;
    opacity: 0.55;
  }

  ${p =>
    p.$variant === 'quiet' &&
    css`
      border-color: transparent;
    `}

  ${p =>
    (p.$variant === 'primary' || p.$variant === 'danger') &&
    css`
      --button-fill: ${p.$variant === 'danger'
        ? '#a22634'
        : 'var(--primary-action)'};
      color: #fff;
      background: var(--button-fill);
      border-color: transparent;

      &:hover:not(:disabled) {
        background: color-mix(in srgb, var(--button-fill) 84%, white);
      }
    `}

  ${p =>
    p.$variant === 'danger-outline' &&
    css`
      color: color-mix(in srgb, var(--danger-action) 55%, currentColor);
      &:hover:not(:disabled) {
        background: color-mix(in srgb, var(--danger-action) 13%, transparent);
      }
    `}
`

export const SplitLayout = styled.div<{ $showDetail: boolean }>`
  flex: 1;
  min-height: 0;
  display: grid;
  grid-template-columns: clamp(300px, 33%, 405px) minmax(0, 1fr);

  @media ${FAVORITES_MOBILE_QUERY} {
    grid-template-columns: minmax(0, 1fr);
    & > ${p => (p.$showDetail ? ':first-child' : ':last-child')} {
      display: none;
    }
  }
`

export const ListPane = styled.section`
  display: flex;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
  padding: 16px var(--pane-padding) 0;
  gap: 12px;
  background: ${p => p.theme.drawerBackground};
  border-right: var(--divider);
  overflow: auto;

  ul {
    flex: 1;
    overflow: auto;
    list-style: none;
    margin: 0 -4px;
    padding: 4px;
    min-height: 0;
  }

  @media ${FAVORITES_MOBILE_QUERY} {
    border-right: 0;
  }

  @media (max-height: 520px) {
    ul {
      flex: 1 0 auto;
      overflow: visible;
    }
  }
`

export const ListTools = styled.div`
  display: grid;
  gap: 8px;
`

export const SearchField = styled.label`
  --field-leading-space: 34px;
  display: flex;
  align-items: center;
  position: relative;
  min-width: 0;

  svg {
    position: absolute;
    left: 10px;
    color: var(--muted);
    pointer-events: none;
  }
  input {
    width: 100%;
  }
`

export const SelectionBar = styled.div`
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 8px;
  min-height: 40px;
  border-bottom: var(--divider);
  color: var(--muted);
  font-size: 13px;
  font-variant-numeric: tabular-nums;
`

export const SelectionLabel = styled.label`
  display: inline-flex;
  align-items: center;
  gap: 8px;
  min-height: 40px;
  padding-inline: 8px;
  color: inherit;
  cursor: pointer;
`

export const Checkbox = styled.input.attrs({ type: 'checkbox' })`
  appearance: none;
  flex: none;
  display: inline-grid;
  place-items: center;
  width: 18px;
  height: 18px;
  box-sizing: border-box;
  margin: 0;
  padding: 0;
  cursor: pointer;
  color: white;
  background: ${p => p.theme.inputBackground};
  border: 1px solid var(--muted);
  border-radius: 4px;

  &:checked,
  &:indeterminate {
    background: var(--primary-action);
    border-color: var(--accent);
  }

  &:checked::before {
    content: '';
    width: 5px;
    height: 9px;
    border: solid currentColor;
    border-width: 0 2px 2px 0;
    transform: translateY(-1px) rotate(45deg);
  }

  &:indeterminate::before {
    content: '';
    width: 9px;
    height: 2px;
    border: 0;
    background: currentColor;
    transform: none;
  }

  @media (forced-colors: active) {
    appearance: auto;
    &:checked::before,
    &:indeterminate::before {
      content: none;
    }
  }
`

export const ListRow = styled.li`
  position: relative;
  display: flex;
  align-items: stretch;
  gap: 0;
  margin-bottom: 4px;
  border: 1px solid transparent;
  border-radius: var(--control-radius);

  &[data-active='true'] {
    border-color: color-mix(in srgb, var(--accent) 45%, transparent);
    background: var(--accent-surface);
  }

  &:hover {
    background: var(--accent-surface);
  }

  button {
    display: flex;
    flex: 1;
    flex-direction: column;
    justify-content: center;
    gap: 3px;
    min-width: 0;
    min-height: 48px;
    border: 0;
    background: transparent;
    color: inherit;
    border-radius: var(--control-radius);
    cursor: pointer;
    font: inherit;
    font-weight: 600;
    padding: 7px 9px 7px 2px;
    text-align: left;
    overflow-wrap: anywhere;
  }

  small {
    color: var(--muted);
    font-size: 12px;
    font-weight: 400;
  }
`

export const ListFooter = styled.div`
  flex: none;
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 8px;
  margin-inline: calc(-1 * var(--pane-padding));
  padding: 10px var(--pane-padding);
  border-top: var(--divider);
  font-size: 13px;

  > span {
    color: var(--muted);
  }
`

export const DialogFooter = styled.footer`
  flex: none;
  display: flex;
  justify-content: space-between;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px 16px;
  border-top: var(--divider);
  padding: 10px var(--pane-padding);

  > span {
    color: var(--muted);
    font-variant-numeric: tabular-nums;
  }

  @media ${FAVORITES_MOBILE_QUERY} {
    > ${Actions} {
      margin-left: auto;
    }
  }
`

export const ArchiveName = styled.div`
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 0;
  overflow-wrap: anywhere;

  svg {
    color: var(--muted);
    flex: none;
  }
`

export const DetailPane = styled.section`
  min-width: 0;
  min-height: 0;
  padding: 16px var(--pane-padding);
  overflow: auto;
  display: flex;
  flex-direction: column;
  gap: 16px;

  h2 {
    margin: 0;
    font-size: clamp(20px, 2.2vw, 26px);
    line-height: 1.25;
    overflow-wrap: anywhere;
  }
`

export const DetailToolbar = styled(Actions)`
  justify-content: space-between;
`

export const Field = styled.label`
  display: grid;
  gap: 6px;
  font-size: 13px;
  font-weight: 600;

  & select {
    width: min(100%, 320px);
  }
`

export const CodePanel = styled.div`
  display: flex;
  flex: 1;
  flex-direction: column;
  min-width: 0;
  min-height: 180px;
  overflow: hidden;
  border: var(--field-border);
  border-radius: 10px;
  background: ${p => p.theme.inputBackground};

  > label,
  > span {
    padding: 8px 12px;
    border-bottom: var(--divider);
    color: var(--muted);
    font-size: 12px;
    font-weight: 600;
  }

  & pre,
  && textarea {
    flex: 1;
    margin: 0;
    padding: 14px;
    border: 0;
    border-radius: 0;
    color: inherit;
    background: transparent;
    font: 13px / 1.65 ${p => p.theme.codeBlockFont};
    overflow: auto;
    white-space: pre-wrap;
    overflow-wrap: anywhere;
  }

  && textarea {
    resize: none;
  }
  &:focus-within {
    outline: 2px solid var(--accent);
    outline-offset: 2px;
  }
  && textarea:focus-visible {
    outline: 0;
  }
`

export const EmptyState = styled.div`
  display: flex;
  flex: 1;
  flex-direction: column;
  justify-content: center;
  align-items: center;
  gap: 8px;
  padding: 16px;
  text-align: center;
  color: var(--muted);

  strong {
    color: ${p => p.theme.primaryText};
  }
`

export const Status = styled.div<{ $error?: boolean }>`
  padding: 10px var(--pane-padding);
  border-top: var(--divider);
  background: ${p =>
    p.$error
      ? 'color-mix(in srgb, var(--danger-action) 10%, transparent)'
      : 'var(--accent-surface)'};
  overflow-wrap: anywhere;
`

export const MobileBackButton = styled(Button)`
  display: none;

  @media ${FAVORITES_MOBILE_QUERY} {
    display: inline-flex;
    align-self: flex-start;
  }
`
