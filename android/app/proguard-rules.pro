# Rows and ops are (de)serialized by kotlinx.serialization, whose generated
# serializers are found by name.
-keepattributes *Annotation*, InnerClasses
-keep,includedescriptorclasses class zone.ave.todont.**$$serializer { *; }
-keepclassmembers class zone.ave.todont.** { *** Companion; }
-keepclasseswithmembers class zone.ave.todont.** { kotlinx.serialization.KSerializer serializer(...); }
-dontwarn com.google.errorprone.annotations.**
-dontwarn javax.annotation.**
