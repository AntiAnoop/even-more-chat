import 'react-native-url-polyfill/auto'
import React from 'react'
import {registerRootComponent} from 'expo'
import Root from '../shared/Root'
function Mobile(){return <Root publicKey={process.env.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY}/>}
registerRootComponent(Mobile)