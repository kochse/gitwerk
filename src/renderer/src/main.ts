import { mount } from 'svelte'
import App from './App.svelte'
import './styles.css'
import './theme.svelte' // sets the color theme before the first paint

mount(App, { target: document.getElementById('root')! })
