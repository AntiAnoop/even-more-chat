/// <reference types="vite/client" />
import React from 'react'
import {createRoot} from 'react-dom/client'
import Root from '../shared/Root'
const {VITE_SUPABASE_PUBLISHABLE_KEY:key,VITE_SUPABASE_URL:server,VITE_APP_NAME:name}=import.meta.env
createRoot(document.getElementById('root')!).render(<Root publicKey={key} {...server?{server:new URL(server).origin,about:{name,site:location.origin}}:{}}/>)
