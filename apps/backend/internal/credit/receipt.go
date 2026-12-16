package credit

// ValidReceiptMethod accepts only explicit classifications of value received.
// "other" covers goods and other non-money movements. A missing method means
// the author didn't classify the receipt and must not be interpreted as cash.
func ValidReceiptMethod(method string) bool {
	return method == "cash" || method == "bank" || method == "other"
}
