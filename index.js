/**
 * @format
 */

import {AppRegistry} from 'react-native';
import App from '@/app';
import {registerWidgetTaskHandler} from 'react-native-android-widget';
import {libertyWidgetTask} from '@/widget';
import {name as appName} from './app.json';

registerWidgetTaskHandler(libertyWidgetTask);
AppRegistry.registerComponent(appName, () => App);
