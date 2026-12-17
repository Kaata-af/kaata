import ExpoModulesCore
import StoreKit

public class KaataStorefrontModule: Module {
  private static func availability() async -> String {
    guard let storefront = await Storefront.current else { return "unverified" }
    let code = storefront.countryCode
    guard code.utf8.count == 3, code.utf8.allSatisfy({ (65...90).contains($0) }) else {
      return "unverified"
    }
    return code == "USA" ? "available" : "unsupported"
  }

  public func definition() -> ModuleDefinition {
    Name("KaataStorefront")

    AsyncFunction("hesabPayAvailability") { () async -> String in
      return await KaataStorefrontModule.availability()
    }

    // Preserve the old boolean bridge for earlier JS bundles.
    AsyncFunction("canOpenHesabPay") { () async -> Bool in
      return await KaataStorefrontModule.availability() == "available"
    }
  }
}
