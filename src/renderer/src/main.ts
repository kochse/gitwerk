import { mount } from 'svelte'
import App from './App.svelte'
import './styles.css'
import './theme.svelte' // sets the color theme before the first paint
import './prefs.svelte' // sets density and accent color before the first paint
import { api } from './api'

// macOS draws the window with vibrancy behind a transparent page (see createWindow)
if (api.platform === 'darwin') document.documentElement.dataset.vibrancy = ''

mount(App, { target: document.getElementById('root')! })
