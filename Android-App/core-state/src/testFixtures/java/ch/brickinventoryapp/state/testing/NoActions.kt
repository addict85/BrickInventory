package ch.brickinventoryapp.state.testing

import java.lang.reflect.Proxy

/**
 * An actions interface whose every call does nothing, for a screen test that only looks at what
 * the screen draws. A hand-written object with thirty empty overrides hides the one the test is
 * about; only interfaces whose functions return Unit fit, any other result throws.
 */
inline fun <reified T : Any> noActions(): T =
    Proxy.newProxyInstance(T::class.java.classLoader, arrayOf(T::class.java)) { proxy, method, args ->
        when (method.name) {
            "equals" -> proxy === args?.firstOrNull()
            "hashCode" -> System.identityHashCode(proxy)
            "toString" -> "noActions<${T::class.java.simpleName}>"
            else -> {
                check(method.returnType == Void.TYPE) { "${method.name} returns ${method.returnType}, not Unit" }
                null
            }
        }
    } as T
