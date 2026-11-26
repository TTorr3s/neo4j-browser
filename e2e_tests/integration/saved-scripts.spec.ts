/*
 * Copyright (c) 2002-2021 "Neo4j,"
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
import JSZip = require('jszip')

/* global cy */

const openFavorites = () =>
  cy.get('[data-testid="navigationFavorites"]').click()
const favoriteDialog = () => cy.get('dialog[aria-labelledby="favorites-title"]')
const favoriteList = () => cy.get('[aria-label="Saved queries"]')
const favoriteDetails = () => cy.get('[aria-label="Favorite details"]')

describe('Favorites dialog', () => {
  beforeEach(() => {
    cy.visit('/', {
      onBeforeLoad(win) {
        win.localStorage.setItem(
          'neo4j.documents',
          JSON.stringify([
            { id: 'one', content: '// First query\nRETURN 1' },
            { id: 'two', content: 'RETURN 2' }
          ])
        )
        const copy = cy.stub().as('copy').resolves()
        Object.defineProperty(win.navigator, 'clipboard', {
          value: { writeText: copy }
        })
        const saveFile = cy
          .stub()
          .as('saveFile')
          .resolves({
            createWritable: async () => ({
              write: async () => undefined,
              close: async () => undefined
            })
          })
        Object.defineProperty(win, 'showSaveFilePicker', { value: saveFile })
      }
    })
  })

  it('opens over another drawer and saves or discards both editable fields', () => {
    cy.get('[data-testid="navigationDBMS"]')
      .click()
      .should('have.attr', 'aria-expanded', 'true')
    openFavorites()
    favoriteDialog().should('have.attr', 'open')
    favoriteList().contains('button', 'First query').click()
    favoriteDetails().find('pre').should('contain.text', 'RETURN 1')
    favoriteDetails()
      .contains('button', /^Edit$/)
      .click()
    favoriteDetails().find('input').clear().type('Discarded title')
    favoriteDetails().find('textarea').clear().type('RETURN 99')
    favoriteDialog().contains('button', 'Close').click()
    cy.get('dialog[role="alertdialog"]').contains('Discard changes?')
    cy.get('dialog[role="alertdialog"]').contains('button', 'Cancel').click()
    favoriteDetails().find('textarea').should('have.value', 'RETURN 99')
    favoriteDetails().contains('button', 'Discard changes').click()
    favoriteDetails().find('pre').should('contain.text', 'RETURN 1')
    favoriteDetails()
      .contains('button', /^Edit$/)
      .click()
    favoriteDetails().find('input').clear().type('Renamed query')
    favoriteDetails().find('textarea').clear().type('RETURN 99')
    favoriteDetails().contains('button', 'Save favorite').click()
    favoriteDetails().contains('button', 'Copy Cypher').click()
    cy.get('@copy').should('have.been.calledWith', 'RETURN 99')
    favoriteDetails().contains('button', 'Export .cypher').click()
    cy.get('@saveFile').should('have.been.calledWithMatch', {
      suggestedName: 'Renamed query.cypher'
    })
    favoriteDialog().contains('button', 'Close').click()
    cy.get('[data-testid="navigationFavorites"]').should('have.focus')
    cy.get('[data-testid="navigationDBMS"]').should(
      'have.attr',
      'aria-expanded',
      'true'
    )
    cy.reload()
    openFavorites()
    favoriteList().contains('button', 'Renamed query').click()
    favoriteDetails().find('pre').should('have.text', 'RETURN 99')
  })

  it('confirms individual and batch deletion and preserves the selection when cancelled', () => {
    openFavorites()
    favoriteList().contains('button', 'First query').click()
    favoriteDetails().contains('button', 'Delete favorite').click()
    cy.get('dialog[role="alertdialog"]').contains('Delete “First query”?')
    cy.get('dialog[role="alertdialog"]').contains('button', 'Cancel').click()
    favoriteList().find('[aria-label="Select First query"]').check()
    favoriteList().find('[aria-label="Select RETURN 2"]').check()
    favoriteList().contains('button', 'Delete selected').click()
    cy.get('dialog[role="alertdialog"]').contains('Delete 2 saved queries?')
    cy.get('dialog[role="alertdialog"]').contains('button', 'Cancel').click()
    favoriteList()
      .find('input[aria-label^="Select "]:checked')
      .should('have.length', 2)
    favoriteList().contains('button', 'Delete selected').click()
    cy.get('dialog[role="alertdialog"]')
      .contains('button', /^Delete$/)
      .click()
    favoriteList().contains('No saved queries yet.')
    cy.reload()
    openFavorites()
    favoriteList().contains('No saved queries yet.')
  })

  it('previews a ZIP before saving and imports only the checked files', () => {
    const zip = new JSZip()
    zip.file('Reports/Include.cypher', 'RETURN 3')
    zip.file('Skip/Exclude.cypher', 'RETURN 4')
    cy.then(() => zip.generateAsync({ type: 'uint8array' })).then(bytes => {
      const archive = {
        contents: Cypress.Buffer.from(bytes),
        fileName: 'queries.zip'
      }
      openFavorites()
      favoriteDialog()
        .find('input[type="file"]')
        .selectFile(archive, { force: true })
      cy.get('[aria-label="Queries to import"]')
        .contains('button', 'Include')
        .click()
      cy.get('[aria-label="Cypher preview"]').should('have.text', 'RETURN 3')
      cy.window().then(win => {
        expect(
          JSON.parse(win.localStorage.getItem('neo4j.documents') ?? '[]')
        ).to.have.length(2)
      })
      favoriteDialog().contains('button', 'Cancel import').click()
      favoriteDialog().contains('button', 'Close').click()
      cy.get('.filedrop').selectFile(archive, { action: 'drag-drop' })
      cy.get('[aria-label="Import Skip/Exclude.cypher"]').uncheck()
      favoriteDialog().contains('button', 'Import 1 query').click()
      favoriteList().contains('button', 'Include')
      favoriteList().contains('button', 'Exclude').should('not.exist')
      favoriteList().find('select').contains('option', 'Reports')
      favoriteList()
        .find('select')
        .contains('option', 'Skip')
        .should('not.exist')
    })
  })

  it('opens the newly saved result directly', () => {
    cy.get('[data-testid="navigationDocuments"]').click()
    cy.get('#db-documents').contains('Cypher help').click()
    cy.contains('[data-testid="frameCommand"]', ':help cypher')
      .closest('[data-testid="frame"]')
      .find('[data-testid="frame-Favorite"]')
      .click()
    favoriteDetails().find('h2').should('have.text', ':help cypher')
    favoriteDetails().contains('button', 'Open in editor').click()
    cy.get('[data-testid="currentlyEditing"]').should(
      'contain.text',
      ':help cypher'
    )
    favoriteDialog().should('not.exist')
  })

  it('creates a folder and moves a saved favorite into it', () => {
    openFavorites()
    favoriteList().contains('button', 'First query').click()
    favoriteList().contains('button', 'New folder').click()
    cy.get('[aria-labelledby="favorites-folder-title"]').within(() => {
      cy.get('input').type('References')
      cy.contains('button', 'Save folder').click()
    })
    favoriteDetails().find('select').select('References')
    favoriteList().find('select').select('References')
    favoriteList()
      .find('li[data-testid="savedScriptListItem"]')
      .should('have.length', 1)
  })

  it('uses separate list and detail views on a narrow screen', () => {
    cy.viewport(390, 720)
    openFavorites()
    favoriteList().contains('button', 'First query').click()
    favoriteDetails().should('be.visible')
    favoriteList().should('not.be.visible')
    favoriteDetails()
      .contains('button', 'Back to list')
      .should('have.focus')
      .click()
    favoriteList().should('be.visible')
    favoriteList().find('input[data-pane-focus]').should('have.focus')
  })
})
