import Decimal from 'decimal.js';
import {validQuantityString} from './contracts.js';

const WeightDecimal=Decimal.clone({precision:40});

export function calculateShipmentSilverWeight(quantity:string,singleWeight:string):string{
 const count=quantity.trim(),weight=singleWeight.trim();
 if(!validQuantityString(count)||!validQuantityString(weight))return '';
 return new WeightDecimal(count).times(weight).toDecimalPlaces(4).toFixed();
}
