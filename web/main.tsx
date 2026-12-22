/// <reference types="vite/client" />
import React from 'react'
import {createRoot} from 'react-dom/client'
import Root from '../shared/Root'
createRoot(document.getElementById('root')!).render(<Root publicKey={import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY}/>)