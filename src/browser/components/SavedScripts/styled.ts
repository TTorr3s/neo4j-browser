import styled from 'styled-components'

export const SavedScriptsFolderCollapseIcon = styled.span`
  margin-right: 3px;
  width: 8px;
  display: inline-block;
  vertical-align: middle;
`

export const StyledSavedScriptsButton = styled.button<{ color?: string }>`
  color: ${props => (props.color ? props.color : props.theme.drawerTextMuted)};
  background: transparent;
  border: none;
  outline: none;
  padding: 3px;
  transition: color ease-in-out 0.3s;
  cursor: pointer;

  &:hover {
    color: ${props => (props.color ? props.color : props.theme.drawerText)};
  }
`

export const QueryStatsSectionContainer = styled.div`
  margin-bottom: 12px;
`

export const QueryStatsSectionHeader = styled.div`
  display: flex;
  align-items: center;
  font-size: 11px;
  font-weight: 600;
  text-transform: uppercase;
  letter-spacing: 0.5px;
  color: ${props => props.theme.drawerTextMuted};
  margin-bottom: 4px;
`

export const QueryStatsItem = styled.div`
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 4px 5px;
  cursor: pointer;
  border-radius: 3px;

  &:hover {
    background-color: ${props => props.theme.hoverBackground};
  }
`

export const QueryStatsItemText = styled.div`
  flex: 1;
  font-size: 13px;
  color: ${props => props.theme.drawerTextMuted};
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  margin-right: 8px;

  ${QueryStatsItem}:hover & {
    color: ${props => props.theme.drawerText};
  }
`

export const QueryStatsItemCount = styled.span`
  font-size: 11px;
  color: ${props => props.theme.drawerTextMuted};
  margin-right: 6px;
  flex-shrink: 0;
`

export const QueryStatsItemActions = styled.div`
  flex-shrink: 0;
  visibility: hidden;

  ${QueryStatsItem}:hover & {
    visibility: visible;
  }
`
