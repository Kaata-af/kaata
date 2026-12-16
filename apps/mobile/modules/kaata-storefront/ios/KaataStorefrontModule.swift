import ExpoModulesCore
import StoreKit

public class KaataStorefrontModule: Module {
  public func definition() -> ModuleDefinition {
    Name("KaataStorefront")

    AsyncFunction("canOpenHesabPay") { () async -> Bool in
      // The App Store account can change during a session. A missing storefront is ineligible.
      return await Storefront.current?.countryCode == "USA"
    }
  }
}
