# Rows and ops are (de)serialized by kotlinx.serialization, whose generated
# serializers are found by name.
-keepattributes *Annotation*, InnerClasses
-keep,includedescriptorclasses class app.todont.android.**$$serializer { *; }
-keepclassmembers class app.todont.android.** { *** Companion; }
-keepclasseswithmembers class app.todont.android.** { kotlinx.serialization.KSerializer serializer(...); }
-dontwarn com.google.errorprone.annotations.**
-dontwarn javax.annotation.**
