package dev.boonya.libertycontrol

import android.app.Application
import dev.boonya.libertycontrol.integration.AndroidLibertyControl
import dev.boonya.libertycontrol.integration.LibertyControlPackage
import com.facebook.react.PackageList
import com.facebook.react.ReactApplication
import com.facebook.react.ReactHost
import com.facebook.react.ReactNativeApplicationEntryPoint.loadReactNative
import com.facebook.react.defaults.DefaultReactHost.getDefaultReactHost

class MainApplication : Application(), ReactApplication {

  internal val libertyControl by lazy { AndroidLibertyControl(this) }

  override val reactHost: ReactHost by lazy {
    getDefaultReactHost(
      context = applicationContext,
      packageList =
        PackageList(this).packages.apply {
          add(LibertyControlPackage(libertyControl.owner))
        },
    )
  }

  override fun onCreate() {
    super.onCreate()
    loadReactNative(this)
  }
}
