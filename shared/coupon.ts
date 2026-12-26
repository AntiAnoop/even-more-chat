import type {Offer} from './offer'
import {fill} from './say'
import {money} from './shop'
// "FESTIVE10: 10% off, up to ₹500 · from ₹999"
export const couponText=(c:NonNullable<Offer['coupon']>)=>[c.code+': '+fill('* off',c.percent!==null?c.percent+'%':money(c.amount!))+(c.most!==null?', '+fill('up to *',money(c.most)):''),c.minimum?fill('on orders from *',money(c.minimum)):''].filter(Boolean).join(' · ')
// Why a code takes nothing off.
export const couponProblems:Record<string,string>={unknown:'There is no such code.',soon:'This code starts later.',over:'This code has ended.',used_up:'This code was used as often as it may be.',had_it:'This customer already used this code.'}
